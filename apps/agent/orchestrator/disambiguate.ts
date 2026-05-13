// =============================================================================
// apps/agent/src/orchestrator/disambiguate.ts
//
// Company disambiguation — resolves an ambiguous search query into a single
// confident CompanyIdentity before the orchestrator runs agents.
//
// Strategy (in priority order):
//   1. Exact domain match in Typesense index   → highest confidence
//   2. Direct website fetch when domain given
//   3. MCA / Companies House name search       → for IN / UK regions
//   4. Fuzzy name match across CSE results     → fallback
//
// Returns: CompanyIdentity (resolved) or throws DisambiguationError
// =============================================================================

import axios from "axios";
import Typesense from "typesense";
import {
  CompanyIdentity,
  DisambiguationCandidate,
  DisambiguateRequest,
  Region,
} from "@companyscore/shared-types";
import { getCachedSearchResults, cacheSearchResults } from "../cache/redis.js";
import {
  buildCandidateFromWebsite,
  searchWikidataCompanies,
} from "../search/freeSearch.js";

// ─── Errors ───────────────────────────────────────────────────────────────────

export class DisambiguationError extends Error {
  constructor(
    message: string,
    public readonly candidates: DisambiguationCandidate[] = []
  ) {
    super(message);
    this.name = "DisambiguationError";
  }
}

// ─── Typesense client ─────────────────────────────────────────────────────────

const ts = new Typesense.Client({
  nodes: [{
    host:     process.env.TYPESENSE_HOST     ?? "localhost",
    port:     Number(process.env.TYPESENSE_PORT ?? 8108),
    protocol: "http",
  }],
  apiKey:                   process.env.TYPESENSE_API_KEY ?? "xyz",
  connectionTimeoutSeconds: 3,
});

// ─── Google CSE search ────────────────────────────────────────────────────────

async function freeCompanySearch(query: string, num = 5): Promise<any[]> {
  const candidates = await searchWikidataCompanies(query, "GLOBAL", num);
  return candidates.map((candidate) => ({
    title: candidate.name,
    snippet: candidate.snippet,
    link: candidate.sourceUrl,
  }));
}

// ─── Domain age + validity check ─────────────────────────────────────────────

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function isLikelyCompanyDomain(domain: string): boolean {
  const noisy = [
    "linkedin.com", "glassdoor.com", "crunchbase.com", "wikipedia.org",
    "facebook.com", "twitter.com", "instagram.com", "youtube.com",
    "indeed.com", "ambitionbox.com", "quora.com", "reddit.com",
    "bloomberg.com", "forbes.com", "techcrunch.com",
  ];
  return !noisy.some((d) => domain.includes(d));
}

// ─── Build CompanyIdentity from a candidate ───────────────────────────────────

function buildIdentity(
  candidate: DisambiguationCandidate,
  req: DisambiguateRequest
): CompanyIdentity {
  return {
    name:      candidate.name,
    domain:    candidate.domain,
    website:   candidate.domain ? `https://${candidate.domain}` : null,
    region:    candidate.region ?? req.region ?? "GLOBAL",
    sourceUrl: candidate.sourceUrl,
    logoUrl:   candidate.logoUrl,
    industry:  candidate.industry,
    headcount: candidate.headcount,
  };
}

// =============================================================================
// Strategy 1 — Typesense exact domain lookup
// =============================================================================

async function byTypesenseDomain(
  domain: string
): Promise<DisambiguationCandidate | null> {
  try {
    const result = await ts
      .collections(process.env.TYPESENSE_COLLECTION ?? "companies")
      .documents()
      .search({ q: domain, query_by: "domain", per_page: 1 });

    const hit = result.hits?.[0]?.document as any;
    if (!hit) return null;

    return {
      id:         hit.id,
      name:       hit.name,
      domain:     hit.domain,
      region:     hit.region,
      snippet:    hit.description ?? "",
      sourceUrl:  `https://${hit.domain}`,
      confidence: 0.98,
      logoUrl:    hit.logoUrl,
      industry:   hit.industry,
      headcount:  hit.headcount,
    };
  } catch {
    return null; // Typesense unavailable
  }
}

// =============================================================================
// Strategy 2 — Google CSE "site:<domain>" query
// =============================================================================

async function byCSESite(
  domain: string,
  name: string
): Promise<DisambiguationCandidate | null> {
  try {
    return await buildCandidateFromWebsite(domain, name);
  } catch {
    return null;
  }
}

// =============================================================================
// Strategy 3 — Google CSE broad name search (returns candidates list)
// =============================================================================

async function byCSEBroadSearch(
  name: string,
  region: string
): Promise<DisambiguationCandidate[]> {
  const regionHint =
    region === "IN" ? "India" :
    region === "UK" ? "United Kingdom" :
    region === "US" ? "USA" : "";

  const query = `${name} company official website ${regionHint}`.trim();

  try {
    void query;
    return await searchWikidataCompanies(name, region as Region, 6);
  } catch {
    return [];
  }
}

// =============================================================================
// Strategy 4 — MCA (India) name search
// =============================================================================

async function byMCASearch(
  name: string
): Promise<DisambiguationCandidate | null> {
  if (!process.env.MCA_API_KEY) return null;

  try {
    const res = await axios.get(
      `${process.env.MCA_BASE_URL ?? "https://api.mca.gov.in"}/company/search`,
      {
        params:  { companyName: name, maxRecords: 5 },
        headers: { "x-api-key": process.env.MCA_API_KEY },
        timeout: 8_000,
      }
    );

    const company = res.data?.companyDetails?.[0];
    if (!company) return null;

    return {
      id:         company.cin ?? `mca_${name}`,
      name:       company.companyName,
      domain:     "",
      snippet:    `CIN: ${company.cin} · Status: ${company.companyStatus}`,
      sourceUrl:  `https://www.mca.gov.in/mcafoportal/viewCompanyMasterData.do`,
      confidence: 0.82,
      region:     "IN",
    };
  } catch {
    return null;
  }
}

// =============================================================================
// Main disambiguate() — called by orchestrator/index.ts
// =============================================================================

export interface DisambiguateResult {
  identity:   CompanyIdentity;
  confidence: number;
  source:     "typesense" | "cse_site" | "cse_broad" | "mca" | "provided";
  candidates: DisambiguationCandidate[];
}

export async function disambiguate(
  req: DisambiguateRequest
): Promise<DisambiguateResult> {
  const { companyName, domain, region = "GLOBAL" } = req;

  // Cache key
  const cacheKey = `disambig:${domain ?? companyName}:${region}`;
  const cached   = await getCachedSearchResults<DisambiguateResult>(cacheKey, region);
  if (cached) return cached;

  let candidates: DisambiguationCandidate[] = [];

  // ── 1. Domain provided — fastest path ────────────────────────────────────
  if (domain) {
    // 1a. Typesense exact match
    const tsHit = await byTypesenseDomain(domain);
    if (tsHit && tsHit.confidence >= 0.9) {
      const result: DisambiguateResult = {
        identity:   buildIdentity(tsHit, req),
        confidence: tsHit.confidence,
        source:     "typesense",
        candidates: [tsHit],
      };
      await cacheSearchResults(cacheKey, region, result);
      return result;
    }

    // 1b. CSE site: query
    const cseHit = await byCSESite(domain, companyName);
    if (cseHit) {
      const result: DisambiguateResult = {
        identity:   buildIdentity({ ...cseHit, domain }, req),
        confidence: cseHit.confidence,
        source:     "cse_site",
        candidates: [cseHit],
      };
      await cacheSearchResults(cacheKey, region, result);
      return result;
    }

    // Domain provided but CSE returned nothing — still use it as-is
    const fallback: CompanyIdentity = {
      name:   companyName,
      domain,
      region: region as any,
    };
    return {
      identity:   fallback,
      confidence: 0.6,
      source:     "provided",
      candidates: [],
    };
  }

  // ── 2. No domain — broad name search ─────────────────────────────────────
  const [cseBroad, mcaHit] = await Promise.allSettled([
    byCSEBroadSearch(companyName, region),
    region === "IN" ? byMCASearch(companyName) : Promise.resolve(null),
  ]);

  if (cseBroad.status === "fulfilled") {
    candidates.push(...cseBroad.value);
  }
  if (mcaHit.status === "fulfilled" && mcaHit.value) {
    candidates.unshift(mcaHit.value); // MCA result takes priority for IN
  }

  if (!candidates.length) {
    throw new DisambiguationError(
      `Could not find any company matching "${companyName}". Try including the domain.`,
      []
    );
  }

  // ── 3. Pick best candidate ────────────────────────────────────────────────
  const best = candidates[0];

  if (best.confidence < 0.55 && candidates.length > 1) {
    // Not confident enough — surface candidates for the user to pick
    throw new DisambiguationError(
      `Found ${candidates.length} possible matches for "${companyName}". Please select one.`,
      candidates
    );
  }

  const result: DisambiguateResult = {
    identity:   buildIdentity(best, req),
    confidence: best.confidence,
    source:     mcaHit.status === "fulfilled" && mcaHit.value ? "mca" : "cse_broad",
    candidates,
  };

  await cacheSearchResults(cacheKey, region, result);
  return result;
}

export async function disambiguateCompany(
  req: DisambiguateRequest,
  selectedCandidateId?: string
): Promise<{
  company: CompanyIdentity;
  candidates: DisambiguationCandidate[];
  needsDisambiguation: boolean;
}> {
  try {
    const result = await disambiguate(req);
    const selected = selectedCandidateId
      ? result.candidates.find((candidate) => candidate.id === selectedCandidateId)
      : null;

    return {
      company: selected ? buildIdentity(selected, req) : result.identity,
      candidates: result.candidates,
      needsDisambiguation: false,
    };
  } catch (err) {
    if (err instanceof DisambiguationError && err.candidates.length > 1) {
      return {
        company: {
          name: req.companyName,
          domain: req.domain ?? null,
          website: req.websiteUrl ?? (req.domain ? `https://${req.domain}` : null),
          region: req.region ?? "GLOBAL",
        },
        candidates: err.candidates,
        needsDisambiguation: true,
      };
    }

    return {
      company: {
        name: req.companyName,
        domain: req.domain ?? null,
        website: req.websiteUrl ?? (req.domain ? `https://${req.domain}` : null),
        region: req.region ?? "GLOBAL",
      },
      candidates: [],
      needsDisambiguation: false,
    };
  }
}
