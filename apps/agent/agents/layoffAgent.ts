// ==============================================================
// CompanyScore — Layoff Agent
//
// Detects layoff risk signals from:
//   • Layoffs.fyi        — structured layoff database (scraped)
//   • Google News CSE    — recent layoff news + funding news
//   • Crunchbase API     — funding status + last round
//   • LinkedIn headcount — delta via CSE proxy
//   • Glassdoor spike    — sudden review surge = departure signal
//
// Returns: LayoffAgentResult with layoff dates, headcount deltas,
//          funding status, and glassdoor review spike detection.
// ==============================================================

import axios from "axios";
import * as cheerio from "cheerio";

import {
  AgentStatus,
  DataSource,
  type LayoffAgentResult,
  type CompanyIdentity,
  type RawDataSample,
} from "@companyscore/shared-types";

import { LAYOFF } from "../scoring/rubric.js";
import { searchGoogleNewsRss, searchWeb } from "../search/freeSearch.js";

// --------------------------------------------------------------
// CONFIG
// --------------------------------------------------------------

const LAYOFFS_FYI_URL    = process.env.LAYOFFS_FYI_URL ?? "https://layoffs.fyi";
const CRUNCHBASE_API_KEY = process.env.CRUNCHBASE_API_KEY;
const CRUNCHBASE_URL     = process.env.CRUNCHBASE_BASE_URL ?? "https://api.crunchbase.com/api/v4";

// How many days back to look for a "recent" layoff (from rubric)
const RECENT_WINDOW_DAYS = LAYOFF.RECENT_LAYOFF_DAYS;

// Glassdoor review spike: if review count grew > 30% in 30d it's a flag
const REVIEW_SPIKE_THRESHOLD = LAYOFF.REVIEW_SPIKE_THRESHOLD;

// --------------------------------------------------------------
// MAIN EXPORT
// --------------------------------------------------------------

export async function runLayoffAgent(
  company: CompanyIdentity,
  glassdoorReviewCount?: number | null
): Promise<LayoffAgentResult> {
  console.log(`[layoffAgent] Starting for: ${company.name}`);

  try {
    const [layoffsResult, newsResult, crunchbaseResult, linkedinResult] =
      await Promise.allSettled([
        fetchFromLayoffsFyi(company),
        fetchLayoffNews(company),
        fetchCrunchbaseFunding(company),
        fetchLinkedInHeadcountDelta(company),
      ]);

    const layoffsFyi  = layoffsResult.status    === "fulfilled" ? layoffsResult.value    : null;
    const news        = newsResult.status        === "fulfilled" ? newsResult.value        : null;
    const crunchbase  = crunchbaseResult.status  === "fulfilled" ? crunchbaseResult.value  : null;
    const linkedin    = linkedinResult.status    === "fulfilled" ? linkedinResult.value    : null;

    // Merge layoff signals — prefer Layoffs.fyi (most accurate), fallback to news
    const layoffEvent = layoffsFyi?.event ?? news?.inferredEvent ?? null;

    const recentLayoffDetected =
      layoffEvent !== null &&
      isWithinDays(layoffEvent.date, RECENT_WINDOW_DAYS);

    // Glassdoor review spike detection
    // If glassdoorReviewCount is passed in and we have a past snapshot:
    // In MVP: check if news mentions "glassdoor" + spike language
    const glassdoorReviewSpike = detectGlassdoorSpike(news?.rawSamples ?? []);

    const rawSamples: RawDataSample[] = [
      ...(layoffsFyi?.rawSamples  ?? []),
      ...(news?.rawSamples        ?? []),
      ...(crunchbase?.rawSamples  ?? []),
      ...(linkedin?.rawSamples    ?? []),
    ].slice(0, 15);

    return {
      status:                    AgentStatus.DONE,
      recentLayoffDetected,
      recentLayoffDate:          layoffEvent?.date          ?? null,
      recentLayoffHeadcount:     layoffEvent?.headcount     ?? null,
      recentLayoffPercent:       layoffEvent?.percent       ?? null,
      linkedinHeadcountDelta90d: linkedin?.delta90d         ?? null,
      fundingStatus:             crunchbase?.fundingStatus  ?? news?.inferredFunding ?? null,
      lastFundingDate:           crunchbase?.lastFundingDate ?? null,
      lastFundingAmountUsd:      crunchbase?.lastFundingAmountUsd ?? null,
      glassdoorReviewSpike,
      rawSamples,
      summary:                   summarizeLayoff(recentLayoffDetected, rawSamples, crunchbase?.fundingStatus ?? news?.inferredFunding ?? null),
      sourcesChecked:            countSources(rawSamples),
      error: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[layoffAgent] Failed for ${company.name}:`, message);

    return {
      status:                    AgentStatus.FAILED,
      recentLayoffDetected:      false,
      recentLayoffDate:          null,
      recentLayoffHeadcount:     null,
      recentLayoffPercent:       null,
      linkedinHeadcountDelta90d: null,
      fundingStatus:             null,
      lastFundingDate:           null,
      lastFundingAmountUsd:      null,
      glassdoorReviewSpike:      false,
      rawSamples:                [],
      summary:                   `Layoff research failed: ${message}`,
      sourcesChecked:            0,
      error:                     message,
    };
  }
}

// --------------------------------------------------------------
// LAYOFFS.FYI — HTML scraping with Cheerio
// No official API — public table at layoffs.fyi
// --------------------------------------------------------------

interface LayoffEvent {
  date:      string;    // ISO 8601
  headcount: number | null;
  percent:   number | null;
}

interface LayoffsFyiResult {
  event:      LayoffEvent | null;
  rawSamples: RawDataSample[];
}

async function fetchFromLayoffsFyi(
  company: CompanyIdentity
): Promise<LayoffsFyiResult> {
  const rawSamples: RawDataSample[] = [];

  try {
    const res = await axios.get(LAYOFFS_FYI_URL, {
      timeout: 20_000,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; CompanyScore/1.0; +https://companyscore.dev)",
        "Accept": "text/html",
      },
    });

    const $ = cheerio.load(res.data as string);

    // Layoffs.fyi renders a table — rows have: company, headcount, %, date, source
    const companyLower = company.name.toLowerCase();
    const aliasesLower = (company.aliases ?? []).map((a) => a.toLowerCase());

    let bestEvent: LayoffEvent | null = null;

    $("table tbody tr").each((_, row) => {
      const cells = $(row).find("td");
      const name  = $(cells[0]).text().trim().toLowerCase();

      const isMatch =
        name.includes(companyLower) ||
        aliasesLower.some((a) => name.includes(a));

      if (!isMatch) return;

      const headcountText = $(cells[1]).text().trim();
      const percentText   = $(cells[2]).text().trim();
      const dateText      = $(cells[3]).text().trim();
      const sourceUrl     = $(cells[4]).find("a").attr("href") ?? null;

      const headcount = parseLayoffNumber(headcountText);
      const percent   = parseLayoffPercent(percentText);
      const date      = parseLayoffDate(dateText);

      if (!date) return;

      // Keep the most recent event
      if (
        !bestEvent ||
        new Date(date) > new Date(bestEvent.date)
      ) {
        bestEvent = { date, headcount, percent };
      }

      rawSamples.push({
        source: DataSource.LAYOFFS_FYI,
        excerpt: `Layoffs.fyi: ${company.name} — ${headcountText} employees (${percentText}) — ${dateText}`,
        url:    sourceUrl,
        date,
        sentiment: "negative",
      });
    });

    return { event: bestEvent, rawSamples };
  } catch (err) {
    console.warn("[layoffAgent] Layoffs.fyi scrape failed:", err);
    return { event: null, rawSamples: [] };
  }
}

// --------------------------------------------------------------
// GOOGLE NEWS — layoff + funding signals
// --------------------------------------------------------------

interface NewsLayoffResult {
  inferredEvent:   LayoffEvent | null;
  inferredFunding: string | null;
  rawSamples:      RawDataSample[];
}

async function fetchLayoffNews(company: CompanyIdentity): Promise<NewsLayoffResult> {
  const rawSamples: RawDataSample[]   = [];
  let inferredEvent: LayoffEvent | null = null;
  let inferredFunding: string | null    = null;

  const queries = [
    `"${company.name}" layoff OR "job cuts" OR "letting go" OR retrenchment`,
    `"${company.name}" funding OR "series" OR "raised" OR investment`,
    `"${company.name}" "employees" headcount growth OR decline`,
  ];

  for (const query of queries) {
    try {
      const items = await searchGoogleNewsRss(query, {
        region: company.region,
        limit: 10,
      });

      for (const item of items) {
        const title   = item.title;
        const snippet = item.snippet;
        const link    = item.link;
        const date    = item.date ?? new Date().toISOString();
        const text    = `${title} ${snippet}`;

        // Try to infer a layoff event from news if Layoffs.fyi missed it
        if (!inferredEvent && isLayoffContent(text)) {
          const headcount = extractHeadcountFromText(text);
          const percent   = extractPercentFromText(text);
          inferredEvent   = { date, headcount, percent };
        }

        // Try to infer funding round from news
        if (!inferredFunding && isFundingContent(text)) {
          inferredFunding = extractFundingRound(text);
        }

        rawSamples.push({
          source:    DataSource.GOOGLE_NEWS,
          excerpt:   truncate(`${title} — ${snippet}`, 280),
          url:       link,
          date,
          sentiment: isLayoffContent(text) ? "negative"
                   : isFundingContent(text) ? "positive"
                   : "neutral",
        });
      }

      await sleep(300);
    } catch (err) {
      console.warn(`[layoffAgent] Google News RSS query failed: "${query}"`, err);
    }
  }

  return {
    inferredEvent,
    inferredFunding,
    rawSamples: rawSamples.slice(0, 10),
  };
}

// --------------------------------------------------------------
// CRUNCHBASE — funding status
// --------------------------------------------------------------

interface CrunchbaseResult {
  fundingStatus:       string | null;
  lastFundingDate:     string | null;
  lastFundingAmountUsd: number | null;
  rawSamples:          RawDataSample[];
}

async function fetchCrunchbaseFunding(
  company: CompanyIdentity
): Promise<CrunchbaseResult> {
  if (!CRUNCHBASE_API_KEY) {
    // Fallback: search Google for funding info
    return await inferFundingFromSearch(company);
  }

  try {
    // Search Crunchbase for the organisation
    const searchRes = await axios.post(
      `${CRUNCHBASE_URL}/searches/organizations`,
      {
        field_ids: ["short_description", "funding_stage", "last_funding_type",
                    "last_funding_at", "last_funding_total"],
        query: [
          { type: "predicate", field_id: "facet_ids", operator_id: "includes", values: ["company"] },
          { type: "predicate", field_id: "name",      operator_id: "contains", values: [company.name] },
        ],
        limit: 3,
      },
      {
        params:  { user_key: CRUNCHBASE_API_KEY },
        timeout: 12_000,
      }
    );

    const entities = searchRes.data?.entities ?? [];
    if (entities.length === 0) return inferFundingFromSearch(company);

    const org       = entities[0]?.properties;
    const rawSample: RawDataSample = {
      source:    DataSource.CRUNCHBASE,
      excerpt:   `Crunchbase: ${company.name} — ${org.funding_stage ?? "Unknown stage"} — Last funding: ${org.last_funding_at ?? "Unknown"}`,
      url:       `https://www.crunchbase.com/organization/${company.name.toLowerCase().replace(/\s+/g, "-")}`,
      date:      org.last_funding_at ?? null,
      sentiment: "neutral",
    };

    return {
      fundingStatus:        org.last_funding_type ?? org.funding_stage ?? null,
      lastFundingDate:      org.last_funding_at   ?? null,
      lastFundingAmountUsd: org.last_funding_total?.value_usd ?? null,
      rawSamples:           [rawSample],
    };
  } catch (err) {
    console.warn("[layoffAgent] Crunchbase API failed, using search fallback:", err);
    return inferFundingFromSearch(company);
  }
}

async function inferFundingFromSearch(
  company: CompanyIdentity
): Promise<CrunchbaseResult> {
  try {
    const items = await searchGoogleNewsRss(
      `"${company.name}" funding series seed round raised million`,
      { region: company.region, limit: 5 }
    );
    let fundingStatus: string | null = null;

    const rawSamples: RawDataSample[] = [];

    for (const item of items) {
      const text = `${item.title} ${item.snippet}`;
      if (!fundingStatus && isFundingContent(text)) {
        fundingStatus = extractFundingRound(text);
      }
      rawSamples.push({
        source:    DataSource.CRUNCHBASE,
        excerpt:   truncate(text, 280),
        url:       item.link,
        date:      item.date,
        sentiment: "neutral",
      });
    }

    return {
      fundingStatus,
      lastFundingDate:     null,
      lastFundingAmountUsd: null,
      rawSamples: rawSamples.slice(0, 3),
    };
  } catch {
    return { fundingStatus: null, lastFundingDate: null, lastFundingAmountUsd: null, rawSamples: [] };
  }
}

// --------------------------------------------------------------
// LINKEDIN HEADCOUNT DELTA — via CSE proxy
// LinkedIn doesn't expose headcount via public API.
// We infer delta from "about" page snippets over two time points.
// In MVP: single-point snapshot — Phase 2 adds historical tracking.
// --------------------------------------------------------------

interface LinkedInDeltaResult {
  delta90d:   number | null;
  rawSamples: RawDataSample[];
}

async function fetchLinkedInHeadcountDelta(
  company: CompanyIdentity
): Promise<LinkedInDeltaResult> {
  try {
    const rawSamples: RawDataSample[] = [];
    const queries = [
      `site:linkedin.com/company "${company.name}" employees`,
      `"${company.name}" "LinkedIn" employees company`,
    ];

    for (const query of queries) {
      const items = await searchWeb(query, { region: company.region, limit: 5 });

      for (const item of items) {
        const text = `${item.title} ${item.snippet}`;
        rawSamples.push({
          source:    DataSource.LINKEDIN,
          excerpt:   truncate(text, 280),
          url:       item.link,
          date:      item.date,
          sentiment: inferHeadcountSentiment(text),
        });
      }

      await sleep(250);
    }

    // Phase 2: compare stored headcount snapshot vs current
    // MVP: return null — no false positives from single data point
    return { delta90d: null, rawSamples: rawSamples.slice(0, 5) };
  } catch {
    return { delta90d: null, rawSamples: [] };
  }
}

// --------------------------------------------------------------
// GLASSDOOR SPIKE DETECTION
// --------------------------------------------------------------

function detectGlassdoorSpike(newsSamples: RawDataSample[]): boolean {
  // Check if any news mentions Glassdoor review surge as a signal
  const spikeKeywords = [
    "glassdoor reviews surge", "flood of reviews", "spike in reviews",
    "hundreds of reviews", "wave of negative", "review bombing",
  ];

  return newsSamples.some((s) =>
    spikeKeywords.some((kw) => s.excerpt.toLowerCase().includes(kw))
  );
}

// --------------------------------------------------------------
// TEXT EXTRACTION HELPERS
// --------------------------------------------------------------

function isLayoffContent(text: string): boolean {
  return /layoff|laid off|job cut|retrench|let go|workforce reduction|headcount reduction|position eliminat/i.test(text);
}

function isFundingContent(text: string): boolean {
  return /series [a-e]|seed round|raised \$|funding round|venture capital|pre-series|angel round|ipo|bootstrapped/i.test(text);
}

function extractHeadcountFromText(text: string): number | null {
  const match = text.match(/(\d[\d,]+)\s*(?:employees?|workers?|people|staff|jobs?)/i);
  if (!match) return null;
  return parseInt(match[1].replace(/,/g, ""), 10) || null;
}

function extractPercentFromText(text: string): number | null {
  const match = text.match(/(\d+(?:\.\d+)?)\s*%\s*(?:of|workforce|staff|employees?)?/i);
  if (!match) return null;
  return parseFloat(match[1]) || null;
}

function extractFundingRound(text: string): string | null {
  const match = text.match(/\b(pre-?seed|seed|series [a-e]|ipo|bootstrapped|angel)\b/i);
  return match ? match[1] : null;
}

function extractPublishedDate(item: Record<string, unknown>): string | null {
  const pagemap  = item.pagemap as Record<string, unknown[]> | undefined;
  const metatags = pagemap?.metatags?.[0] as Record<string, string> | undefined;
  return (
    metatags?.["article:published_time"] ??
    metatags?.["og:updated_time"] ??
    metatags?.["datePublished"] ??
    null
  );
}

// --------------------------------------------------------------
// LAYOFFS.FYI PARSING HELPERS
// --------------------------------------------------------------

function parseLayoffNumber(text: string): number | null {
  const clean = text.replace(/,/g, "").trim();
  const n     = parseInt(clean, 10);
  return isNaN(n) ? null : n;
}

function parseLayoffPercent(text: string): number | null {
  const match = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (!match) return null;
  return parseFloat(match[1]) || null;
}

function parseLayoffDate(text: string): string | null {
  try {
    const d = new Date(text);
    if (isNaN(d.getTime())) return null;
    return d.toISOString();
  } catch {
    return null;
  }
}

function isWithinDays(isoDate: string | null, days: number): boolean {
  if (!isoDate) return false;
  const ageMs = Date.now() - new Date(isoDate).getTime();
  return ageMs <= days * 24 * 60 * 60 * 1000;
}

// --------------------------------------------------------------
// UTILITIES
// --------------------------------------------------------------

function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + "…" : text;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function inferHeadcountSentiment(text: string): "positive" | "neutral" | "negative" {
  if (/declin|drop|down|reduc|cut/i.test(text)) return "negative";
  if (/grow|growth|increase|expanded|hiring/i.test(text)) return "positive";
  return "neutral";
}

function summarizeLayoff(
  recentLayoffDetected: boolean,
  samples: RawDataSample[],
  fundingStatus: string | null
): string {
  const base = recentLayoffDetected
    ? "Recent layoff signal found"
    : "No recent layoff event found in public layoff/news searches";
  const funding = fundingStatus ? `; funding signal: ${fundingStatus}` : "";
  return `${base}${funding}; ${samples.length} samples checked.`;
}

function countSources(samples: RawDataSample[]): number {
  return new Set(samples.map((sample) => sample.source)).size;
}
