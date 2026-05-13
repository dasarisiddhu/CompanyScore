// ==============================================================
// CompanyScore — Web Agent
//
// Collects signals from:
//   • Google News RSS    — recent press coverage + sentiment (FREE)
//   • Glassdoor          — rating extraction via Google News RSS
//                          (site:glassdoor.com queries, FREE)
//   • Trustpilot         — customer sentiment via Google News RSS
//
// Returns: WebAgentResult with ratings, headlines, and raw samples.
// ==============================================================

import {
  AgentStatus,
  DataSource,
  type WebAgentResult,
  type CompanyIdentity,
  type RawDataSample,
} from "@companyscore/shared-types";

import { searchGoogleNewsRss, searchWeb } from "../search/freeSearch.js";

// --------------------------------------------------------------
// CONFIG
// --------------------------------------------------------------

const MAX_NEWS_RESULTS  = parseInt(process.env.FREE_NEWS_MAX_RESULTS ?? "10");
const MAX_RAW_SAMPLES   = 15;

// News headlines that contain these words are negative signals
const NEGATIVE_HEADLINE_PATTERNS = [
  /layoff/i, /laid off/i, /job cut/i, /retrench/i, /bankrupt/i,
  /fraud/i,  /scam/i,    /lawsuit/i, /penalty/i,  /fine/i,
  /shutdown/i, /closure/i, /controversy/i, /scandal/i,
  /whistleblower/i, /misconduct/i, /investigation/i,
];

const POSITIVE_HEADLINE_PATTERNS = [
  /funding/i, /raises \$/i, /series [a-e]/i, /ipo/i,
  /award/i, /recognized/i, /best place to work/i,
  /expansion/i, /partnership/i, /milestone/i, /profitable/i,
];

// --------------------------------------------------------------
// MAIN EXPORT
// --------------------------------------------------------------

export async function runWebAgent(
  company: CompanyIdentity
): Promise<WebAgentResult> {
  console.log(`[webAgent] Starting for: ${company.name}`);

  try {
    const [newsResult, glassdoorResult, trustpilotResult] = await Promise.allSettled([
      fetchGoogleNews(company),
      fetchGlassdoor(company),
      fetchTrustpilot(company),
    ]);

    const news       = newsResult.status       === "fulfilled" ? newsResult.value       : null;
    const glassdoor  = glassdoorResult.status  === "fulfilled" ? glassdoorResult.value  : null;
    const trustpilot = trustpilotResult.status === "fulfilled" ? trustpilotResult.value : null;

    const rawSamples: RawDataSample[] = [
      ...(news?.rawSamples       ?? []),
      ...(glassdoor?.rawSamples  ?? []),
      ...(trustpilot?.rawSamples ?? []),
    ].slice(0, MAX_RAW_SAMPLES);

    return {
      status:                   AgentStatus.DONE,
      googleNewsHeadlines:      news?.headlines              ?? [],
      glassdoorRating:          glassdoor?.rating            ?? null,
      glassdoorReviewCount:     glassdoor?.reviewCount       ?? null,
      glassdoorCeoApproval:     glassdoor?.ceoApproval       ?? null,
      glassdoorInterviewRating: glassdoor?.interviewRating   ?? null,
      trustpilotRating:         trustpilot?.rating           ?? null,
      rawSamples,
      summary:                  summarizeWeb(news?.headlines.length ?? 0, glassdoor?.rating ?? null, trustpilot?.rating ?? null),
      sourcesChecked:           countSources(rawSamples),
      error:                    null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[webAgent] Failed for ${company.name}:`, message);

    return buildEmptyResult(AgentStatus.FAILED, message);
  }
}

// --------------------------------------------------------------
// GOOGLE NEWS / RSS — FREE, no API key needed
// --------------------------------------------------------------

interface NewsResult {
  headlines:   WebAgentResult["googleNewsHeadlines"];
  rawSamples:  RawDataSample[];
}

async function fetchGoogleNews(company: CompanyIdentity): Promise<NewsResult> {
  const headlines: WebAgentResult["googleNewsHeadlines"] = [];
  const rawSamples: RawDataSample[] = [];

  const queries = [
    // Recent news: last 12 months
    `"${company.name}" news`,
    // Negative-specific search — surfaces problems that general search might bury
    `"${company.name}" layoff OR lawsuit OR fraud OR scam OR scandal`,
  ];

  for (const query of queries) {
    try {
      const items = await searchGoogleNewsRss(query, {
        region: company.region,
        limit: MAX_NEWS_RESULTS,
      });

      for (const item of items) {
        const title   = item.title;
        const snippet = item.snippet;
        const link    = item.link;
        const date    = item.date;

        // Parse into headline
        headlines.push({ title, url: link, date: date ?? new Date().toISOString() });

        // Score headline sentiment
        const isNegative = NEGATIVE_HEADLINE_PATTERNS.some((p) => p.test(title));
        const isPositive = POSITIVE_HEADLINE_PATTERNS.some((p) => p.test(title));
        const sentiment  = isNegative ? "negative" : isPositive ? "positive" : "neutral";

        rawSamples.push({
          source:    DataSource.GOOGLE_NEWS,
          excerpt:   truncate(`${title} — ${snippet}`, 280),
          url:       link,
          date,
          sentiment,
        });
      }

      await sleep(300);
    } catch (err) {
      console.warn(`[webAgent] Google News RSS query failed: "${query}"`, err);
    }
  }

  // Deduplicate headlines by URL
  const seen    = new Set<string>();
  const unique  = headlines.filter((h) => {
    if (seen.has(h.url)) return false;
    seen.add(h.url);
    return true;
  });

  // Sort by date descending — most recent first
  unique.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  return {
    headlines:  unique.slice(0, 10),
    rawSamples: rawSamples.slice(0, 10),
  };
}

// --------------------------------------------------------------
// GLASSDOOR — FREE via Google News RSS (site:glassdoor.com)
// Extracts rating from search snippets when available.
// No Apify or paid scraper needed.
// --------------------------------------------------------------

interface GlassdoorResult {
  rating:          number | null;
  reviewCount:     number | null;
  ceoApproval:     number | null;
  interviewRating: number | null;
  rawSamples:      RawDataSample[];
}

async function fetchGlassdoor(company: CompanyIdentity): Promise<GlassdoorResult> {
  const rawSamples: RawDataSample[] = [];
  let rating: number | null          = null;
  let reviewCount: number | null     = null;
  let ceoApproval: number | null     = null;
  let interviewRating: number | null = null;

  const queries = [
    `site:glassdoor.com "${company.name}" reviews rating`,
    `site:glassdoor.com "${company.name}" CEO approval interview`,
    `"${company.name}" glassdoor rating reviews employees`,
  ];

  for (const query of queries) {
    try {
      const items = await searchWeb(query, {
        region: company.region,
        limit: 5,
      });

      for (const item of items) {
        const text = `${item.title} ${item.snippet}`;

        // Extract overall rating — snippets often show "Rated X.X out of 5" or "X.X/5"
        if (rating === null) {
          const ratingMatch =
            text.match(/rated?\s+([\d.]+)\s*(?:out of 5|stars?|\/\s*5)/i) ??
            text.match(/([\d.]+)\s*(?:out of 5|\/\s*5)/i) ??
            text.match(/rating[:\s]+([\d.]+)/i);
          if (ratingMatch) {
            const parsed = parseFloat(ratingMatch[1]);
            if (parsed >= 0 && parsed <= 5) rating = parsed;
          }
        }

        // Extract review count — "X,XXX reviews" or "based on XXX reviews"
        if (reviewCount === null) {
          const countMatch = text.match(/([\d,]+)\s*reviews?/i);
          if (countMatch) {
            const parsed = parseInt(countMatch[1].replace(/,/g, ""), 10);
            if (parsed > 0) reviewCount = parsed;
          }
        }

        // Extract CEO approval — "XX% approve of CEO"
        if (ceoApproval === null) {
          const ceoMatch = text.match(/(\d+)%?\s*(?:approve|approval)/i);
          if (ceoMatch) {
            const parsed = parseInt(ceoMatch[1], 10);
            if (parsed >= 0 && parsed <= 100) ceoApproval = parsed;
          }
        }

        // Extract interview rating
        if (interviewRating === null) {
          const intMatch = text.match(/interview\s*(?:rating|difficulty)[:\s]+([\d.]+)/i);
          if (intMatch) {
            const parsed = parseFloat(intMatch[1]);
            if (parsed >= 0 && parsed <= 5) interviewRating = parsed;
          }
        }

        rawSamples.push({
          source:    DataSource.GLASSDOOR,
          excerpt:   truncate(text, 280),
          url:       item.link,
          date:      item.date,
          sentiment: deriveGlassdoorSentiment(rating),
        });
      }

      await sleep(300);
    } catch (err) {
      console.warn(`[webAgent] Glassdoor RSS query failed: "${query}"`, err);
    }
  }

  return {
    rating,
    reviewCount,
    ceoApproval,
    interviewRating,
    rawSamples: rawSamples.slice(0, 8),
  };
}

// --------------------------------------------------------------
// TRUSTPILOT — FREE via Google News RSS
// --------------------------------------------------------------

interface TrustpilotResult {
  rating:     number | null;
  rawSamples: RawDataSample[];
}

async function fetchTrustpilot(company: CompanyIdentity): Promise<TrustpilotResult> {
  const rawSamples: RawDataSample[] = [];
  let rating: number | null = null;

  try {
    const items = await searchWeb(
      `site:trustpilot.com "${company.name}" reviews rating`,
      { region: company.region, limit: 5 }
    );

    for (const item of items) {
      const text = `${item.title} ${item.snippet}`;

      // Extract rating — Trustpilot snippets often show "Rated X out of 5"
      if (rating === null) {
        const match = text.match(/rated?\s+([\d.]+)\s*(?:out of 5|stars?)/i)
                   ?? text.match(/([\d.]+)\s*\/\s*5/i);
        if (match) {
          const parsed = parseFloat(match[1]);
          if (parsed >= 0 && parsed <= 5) rating = parsed;
        }
      }

      rawSamples.push({
        source:    DataSource.TRUSTPILOT,
        excerpt:   truncate(text, 280),
        url:       item.link,
        date:      item.date,
        sentiment: deriveGlassdoorSentiment(rating),
      });
    }
  } catch (err) {
    console.warn(`[webAgent] Trustpilot RSS query failed:`, err);
  }

  return { rating, rawSamples };
}

// --------------------------------------------------------------
// HELPERS
// --------------------------------------------------------------

function deriveGlassdoorSentiment(
  rating: number | null | undefined
): "positive" | "neutral" | "negative" {
  if (rating == null) return "neutral";
  if (rating >= 3.5)  return "positive";
  if (rating >= 2.5)  return "neutral";
  return "negative";
}

function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + "…" : text;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildEmptyResult(
  status: AgentStatus,
  error: string
): WebAgentResult {
  return {
    status,
    googleNewsHeadlines:      [],
    glassdoorRating:          null,
    glassdoorReviewCount:     null,
    glassdoorCeoApproval:     null,
    glassdoorInterviewRating: null,
    trustpilotRating:         null,
    rawSamples:               [],
    summary:                  `Web research failed: ${error}`,
    sourcesChecked:           0,
    error,
  };
}

function summarizeWeb(
  headlineCount: number,
  glassdoorRating: number | null,
  trustpilotRating: number | null
): string {
  const parts = [`${headlineCount} recent headlines reviewed`];
  if (glassdoorRating != null) parts.push(`Glassdoor ${glassdoorRating.toFixed(1)}/5`);
  if (trustpilotRating != null) parts.push(`Trustpilot ${trustpilotRating.toFixed(1)}/5`);
  return parts.join("; ");
}

function countSources(samples: RawDataSample[]): number {
  return new Set(samples.map((sample) => sample.source)).size;
}
