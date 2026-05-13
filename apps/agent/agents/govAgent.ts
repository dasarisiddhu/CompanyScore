// ==============================================================
// CompanyScore — Government / Legitimacy Agent
//
// Checks company registration across:
//   • MCA v3 API          (India — primary)
//   • Companies House API (UK)
//   • SEC EDGAR           (USA — public, no key needed)
//
// Returns: GovAgentResult with legitimacy status, filing health,
//          director info, EPFO/GST signals, domain age, etc.
// ==============================================================

import axios, { type AxiosInstance } from "axios";
import * as whois from "whois-json";

import {
  AgentStatus,
  LegitimacyStatus,
  DataSource,
  type GovAgentResult,
  type CompanyIdentity,
  type RawDataSample,
  type Region,
} from "@companyscore/shared-types";

import {
  LEGITIMACY,
} from "../scoring/rubric.js";
import { searchWeb } from "../search/freeSearch.js";

// --------------------------------------------------------------
// AXIOS INSTANCES — one per registry
// --------------------------------------------------------------

const mcaClient: AxiosInstance = axios.create({
  baseURL:  process.env.MCA_BASE_URL ?? "https://api.mca.gov.in/MCAService/Services",
  timeout:  15_000,
  headers: {
    "x-api-key":   process.env.MCA_API_KEY ?? "",
    "Content-Type": "application/json",
  },
});

const companiesHouseClient: AxiosInstance = axios.create({
  baseURL: process.env.COMPANIES_HOUSE_BASE_URL ?? "https://api.company-information.service.gov.uk",
  timeout: 15_000,
  auth: {
    username: process.env.COMPANIES_HOUSE_API_KEY ?? "",
    password: "",
  },
});

const secClient: AxiosInstance = axios.create({
  baseURL: process.env.SEC_EDGAR_BASE_URL ?? "https://data.sec.gov",
  timeout: 15_000,
  headers: {
    "User-Agent": process.env.SEC_EDGAR_USER_AGENT ?? "CompanyScore/1.0 hello@companyscore.dev",
  },
});

// --------------------------------------------------------------
// MAIN EXPORT
// --------------------------------------------------------------

export async function runGovAgent(
  company: CompanyIdentity,
  registrationNumber?: string
): Promise<GovAgentResult> {
  console.log(`[govAgent] Starting for: ${company.name} (${company.region})`);

  try {
    switch (company.region) {
      case "IN":
        return await checkIndia(company, registrationNumber);
      case "UK":
        return await checkUK(company, registrationNumber);
      case "US":
        return await checkUS(company, registrationNumber);
      default:
        // For GLOBAL or unknown — try all three, return first hit
        return await checkGlobal(company);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[govAgent] Failed for ${company.name}:`, message);

    return buildEmptyResult(AgentStatus.FAILED, message);
  }
}

// --------------------------------------------------------------
// INDIA — MCA v3 + EPFO + GST signals
// --------------------------------------------------------------

async function checkIndia(
  company: CompanyIdentity,
  cin?: string
): Promise<GovAgentResult> {
  const rawSamples: RawDataSample[] = [];
  let registrationNumber: string | null = cin ?? null;
  let registrationFound   = false;
  let filingsCurrentYear  = false;
  let directors: GovAgentResult["directors"] = [];
  let epfoCompliant: boolean | null = null;
  let gstRegistered: boolean | null = null;

  // Step 1 — Search MCA master data for company
  try {
    const searchRes = await mcaClient.get("/masterData/MCA21/getCompanyDetails", {
      params: {
        companyName: company.name,
        ...(cin ? { cin } : {}),
      },
    });

    const data = searchRes.data;

    if (data && data.companyDetails && data.companyDetails.length > 0) {
      const record = data.companyDetails[0];
      registrationFound   = record.status?.toUpperCase() === "ACTIVE";
      registrationNumber  = record.cin ?? registrationNumber;
      filingsCurrentYear  = isFilingCurrent(record.dateOfLastAgmOrReturn);

      directors = (record.directors ?? []).map((d: Record<string, string>) => ({
        name: d.directorName ?? "Unknown",
        din:  d.din ?? null,
      }));

      rawSamples.push({
        source:    DataSource.MCA,
        excerpt:   `MCA record: ${record.companyName} — Status: ${record.status} — CIN: ${record.cin}`,
        url:       `https://www.mca.gov.in/content/mca/global/en/mca/fo-llp-filing/fo-llp-masterdata-search.html`,
        date:      new Date().toISOString(),
        sentiment: registrationFound ? "positive" : "negative",
      });
    }
  } catch (err) {
    console.warn("[govAgent:IN] MCA API call failed — may need fallback scraping:", err);
    // Non-fatal: continue with partial data
  }

  // Step 2 — EPFO public check (proxy: PF compliance = real employer)
  // EPFO doesn't have a free API — we check via Google CSE as a proxy
  try {
    epfoCompliant = await checkEPFOViaSearch(company.name);
  } catch {
    epfoCompliant = null;
  }

  // Step 3 — GST registration check via public GSTIN search
  try {
    gstRegistered = await checkGSTViaSearch(company.name);
  } catch {
    gstRegistered = null;
  }

  // Step 4 — Domain age check
  const domainAgeYears = await getDomainAge(company.website);

  // Step 5 — Director risk check
  const directorRiskFlag = await checkDirectorRisk(directors);

  // Step 6 — Legitimacy determination
  const legitimacyStatus = determineLegitimacy({
    registrationFound,
    filingsCurrentYear,
    directorRiskFlag,
    domainAgeYears,
    epfoCompliant,
  });

  return {
    status:            AgentStatus.DONE,
    legitimacyStatus,
    registrationFound,
    registrationNumber,
    registrationDate:  null, // available in full MCA record if needed
    filingsCurrentYear,
    directors,
    directorRiskFlag,
    epfoCompliant,
    gstRegistered,
    domainAgeYears,
    addressVerified:   null, // Phase 2 — Google Maps cross-reference
    registrySource:    DataSource.MCA,
    rawSamples,
    error:             null,
  };
}

// --------------------------------------------------------------
// UK — Companies House API
// --------------------------------------------------------------

async function checkUK(
  company: CompanyIdentity,
  companyNumber?: string
): Promise<GovAgentResult> {
  const rawSamples: RawDataSample[] = [];
  let registrationFound   = false;
  let registrationNumber: string | null = companyNumber ?? null;
  let filingsCurrentYear  = false;
  let directors: GovAgentResult["directors"] = [];

  try {
    // Search by company name if no number provided
    if (!companyNumber) {
      const searchRes = await companiesHouseClient.get("/search/companies", {
        params: { q: company.name, items_per_page: 5 },
      });
      const items = searchRes.data?.items ?? [];
      const best  = items[0];
      if (best) companyNumber = best.company_number;
    }

    if (companyNumber) {
      // Fetch full company profile
      const profileRes = await companiesHouseClient.get(`/company/${companyNumber}`);
      const profile = profileRes.data;

      registrationFound  = profile.company_status === "active";
      registrationNumber = profile.company_number;
      filingsCurrentYear = isFilingCurrent(profile.confirmation_statement?.last_made_up_to);

      rawSamples.push({
        source:    DataSource.COMPANIES_HOUSE,
        excerpt:   `Companies House: ${profile.company_name} — Status: ${profile.company_status} — Number: ${profile.company_number}`,
        url:       `https://find-and-update.company-information.service.gov.uk/company/${companyNumber}`,
        date:      new Date().toISOString(),
        sentiment: registrationFound ? "positive" : "negative",
      });

      // Fetch officers (directors)
      const officersRes = await companiesHouseClient.get(
        `/company/${companyNumber}/officers`,
        { params: { items_per_page: 20 } }
      );
      directors = (officersRes.data?.items ?? [])
        .filter((o: Record<string, string>) => o.officer_role === "director" && !o.resigned_on)
        .map((o: Record<string, string>) => ({
          name: o.name ?? "Unknown",
          din:  null,
        }));
    }
  } catch (err) {
    console.warn("[govAgent:UK] Companies House API error:", err);
  }

  const domainAgeYears   = await getDomainAge(company.website);
  const directorRiskFlag = await checkDirectorRisk(directors);

  const legitimacyStatus = determineLegitimacy({
    registrationFound,
    filingsCurrentYear,
    directorRiskFlag,
    domainAgeYears,
    epfoCompliant: null,
  });

  return {
    status:            AgentStatus.DONE,
    legitimacyStatus,
    registrationFound,
    registrationNumber,
    registrationDate:  null,
    filingsCurrentYear,
    directors,
    directorRiskFlag,
    epfoCompliant:     null,
    gstRegistered:     null,
    domainAgeYears,
    addressVerified:   null,
    registrySource:    DataSource.COMPANIES_HOUSE,
    rawSamples,
    error:             null,
  };
}

// --------------------------------------------------------------
// USA — SEC EDGAR full-text search
// --------------------------------------------------------------

async function checkUS(
  company: CompanyIdentity,
  ein?: string
): Promise<GovAgentResult> {
  const rawSamples: RawDataSample[] = [];
  let registrationFound   = false;
  let registrationNumber: string | null = ein ?? null;
  let filingsCurrentYear  = false;
  let directors: GovAgentResult["directors"] = [];

  try {
    // SEC EDGAR company search (returns HTML)
    const searchRes = await axios.get("https://www.sec.gov/cgi-bin/browse-edgar", {
      params: { company: company.name, type: "", datetype: "custom", action: "getcompany" },
      headers: { "User-Agent": process.env.SEC_EDGAR_USER_AGENT ?? "CompanyScore/1.0 hello@companyscore.dev" }
    });

    // SEC returns HTML — parse for CIK
    const cik = extractCIKFromEdgar(searchRes.data);

    if (cik) {
      const submissionsRes = await secClient.get(`/submissions/CIK${cik.padStart(10, "0")}.json`);
      const sub = submissionsRes.data;

      registrationFound  = true;
      registrationNumber = sub.cik;

      // Check if they've filed in the current year
      const recentFilings = sub.filings?.recent;
      if (recentFilings?.filingDate?.length > 0) {
        const latestFiling = recentFilings.filingDate[0];
        filingsCurrentYear = new Date(latestFiling).getFullYear() === new Date().getFullYear();
      }

      rawSamples.push({
        source:    DataSource.SEC_EDGAR,
        excerpt:   `SEC EDGAR: ${sub.name} — CIK: ${sub.cik} — SIC: ${sub.sic}`,
        url:       `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}`,
        date:      new Date().toISOString(),
        sentiment: "positive",
      });
    }
  } catch (err) {
    console.warn("[govAgent:US] SEC EDGAR error:", err);
  }

  const domainAgeYears   = await getDomainAge(company.website);
  const directorRiskFlag = await checkDirectorRisk(directors);

  const legitimacyStatus = determineLegitimacy({
    registrationFound,
    filingsCurrentYear,
    directorRiskFlag,
    domainAgeYears,
    epfoCompliant: null,
  });

  return {
    status:            AgentStatus.DONE,
    legitimacyStatus,
    registrationFound,
    registrationNumber,
    registrationDate:  null,
    filingsCurrentYear,
    directors,
    directorRiskFlag,
    epfoCompliant:     null,
    gstRegistered:     null,
    domainAgeYears,
    addressVerified:   null,
    registrySource:    DataSource.SEC_EDGAR,
    rawSamples,
    error:             null,
  };
}

// --------------------------------------------------------------
// GLOBAL — Try all registries, return first hit
// --------------------------------------------------------------

async function checkGlobal(company: CompanyIdentity): Promise<GovAgentResult> {
  const attempts = [
    checkIndia(company),
    checkUK(company),
    checkUS(company),
  ];

  const results = await Promise.allSettled(attempts);

  for (const result of results) {
    if (
      result.status === "fulfilled" &&
      result.value.registrationFound
    ) {
      return result.value;
    }
  }

  // Return the first fulfilled result even if not found
  for (const result of results) {
    if (result.status === "fulfilled") return result.value;
  }

  return buildEmptyResult(AgentStatus.FAILED, "All registries failed");
}

// --------------------------------------------------------------
// LEGITIMACY DETERMINATION
// --------------------------------------------------------------

interface LegitimacyInputs {
  registrationFound: boolean;
  filingsCurrentYear: boolean;
  directorRiskFlag: boolean;
  domainAgeYears: number | null;
  epfoCompliant: boolean | null;
}

function determineLegitimacy(inputs: LegitimacyInputs): LegitimacyStatus {
  const { registrationFound, filingsCurrentYear, directorRiskFlag, domainAgeYears } = inputs;

  if (!registrationFound) return LegitimacyStatus.LIKELY_FAKE;

  // Registered but high-risk signals
  if (directorRiskFlag) return LegitimacyStatus.UNVERIFIED;
  if (!filingsCurrentYear) return LegitimacyStatus.UNVERIFIED;
  if (domainAgeYears !== null && domainAgeYears < LEGITIMACY.MIN_DOMAIN_AGE_YEARS) {
    return LegitimacyStatus.UNVERIFIED;
  }

  return LegitimacyStatus.VERIFIED;
}

// --------------------------------------------------------------
// DOMAIN AGE CHECK — via WHOIS
// --------------------------------------------------------------

async function getDomainAge(website: string | null | undefined): Promise<number | null> {
  if (!website) return null;

  try {
    const domain  = new URL(website).hostname.replace(/^www\./, "");
    const result  = await whois(domain);
    const created = result.creationDate ?? result.created ?? result["creation date"];
    if (!created) return null;

    const createdDate = new Date(Array.isArray(created) ? created[0] : created);
    const ageMs       = Date.now() - createdDate.getTime();
    return Math.floor(ageMs / (1000 * 60 * 60 * 24 * 365));
  } catch {
    return null;
  }
}

// --------------------------------------------------------------
// DIRECTOR RISK — cross-reference against known flagged directors
// In MVP: simple heuristic. Phase 2: dedicated database.
// --------------------------------------------------------------

async function checkDirectorRisk(
  directors: GovAgentResult["directors"]
): Promise<boolean> {
  if (directors.length === 0) return false;

  // Phase 2: Query a flagged-directors database
  // MVP: Return false — no false positives from empty data
  return false;
}

// --------------------------------------------------------------
// EPFO & GST — Proxy checks via Google search
// (no official free APIs available in MVP)
// --------------------------------------------------------------

async function checkEPFOViaSearch(companyName: string): Promise<boolean | null> {
  try {
    const query = `"${companyName}" EPFO PF registered employees`;
    const items = await searchWeb(query, { region: "IN", limit: 5 });
    // If we find EPFO-related results mentioning the company → likely compliant
    const found = items.some((item) =>
      `${item.title} ${item.snippet}`.toLowerCase().includes("epfo") ||
      `${item.title} ${item.snippet}`.toLowerCase().includes("provident fund")
    );
    return found ? true : null; // null = not enough signal
  } catch {
    return null;
  }
}

async function checkGSTViaSearch(companyName: string): Promise<boolean | null> {
  try {
    const query = `"${companyName}" GST GSTIN registered`;
    const items = await searchWeb(query, { region: "IN", limit: 5 });
    const found = items.some((item) =>
      `${item.title} ${item.snippet}`.toLowerCase().includes("gstin") ||
      `${item.title} ${item.snippet}`.toLowerCase().includes("gst number")
    );
    return found ? true : null;
  } catch {
    return null;
  }
}

// --------------------------------------------------------------
// HELPERS
// --------------------------------------------------------------

/**
 * Returns true if the most recent filing/AGM date
 * was within the current financial year.
 */
function isFilingCurrent(dateStr: string | null | undefined): boolean {
  if (!dateStr) return false;
  try {
    const filed       = new Date(dateStr);
    const currentYear = new Date().getFullYear();
    // Indian FY runs Apr–Mar; UK/US use calendar year
    return filed.getFullYear() >= currentYear - 1;
  } catch {
    return false;
  }
}

/**
 * Crude CIK extractor from SEC EDGAR HTML response.
 * SEC doesn't offer a clean JSON search endpoint.
 */
function extractCIKFromEdgar(html: string): string | null {
  const match = html.match(/CIK=(\d+)/i);
  return match ? match[1] : null;
}

function buildEmptyResult(
  status: AgentStatus,
  error: string
): GovAgentResult {
  return {
    status,
    legitimacyStatus:  LegitimacyStatus.UNVERIFIED,
    registrationFound: false,
    registrationNumber: null,
    registrationDate:  null,
    filingsCurrentYear: false,
    directors:         [],
    directorRiskFlag:  false,
    epfoCompliant:     null,
    gstRegistered:     null,
    domainAgeYears:    null,
    addressVerified:   null,
    registrySource:    DataSource.MCA,
    rawSamples:        [],
    error,
  };
}
