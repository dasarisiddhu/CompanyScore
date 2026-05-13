// ==============================================================
// CompanyScore — Social Agent
//
// Collects employee sentiment signals from:
//   • Reddit     — via Google News RSS (site:reddit.com queries, FREE)
//   • Quora      — scraped via Google News RSS (no official API in MVP)
//   • LinkedIn   — recent public post sentiment via Google News RSS
//
// Returns: SocialAgentResult with sentiment scores, top signals,
//          and raw samples for the "Dig Deeper" section.
// ==============================================================

import {
  AgentStatus,
  DataSource,
  type SocialAgentResult,
  type CompanyIdentity,
  type RawDataSample,
} from "@companyscore/shared-types";

import { getRecencyWeight } from "../scoring/rubric.js";
import { searchWeb } from "../search/freeSearch.js";

// --------------------------------------------------------------
// SUBREDDITS TO TARGET IN SEARCH QUERIES
// --------------------------------------------------------------

const CAREER_SUBREDDITS = [
  "cscareerquestions",
  "jobs",
  "careerguidance",
  "india",
  "IndiaJobs",
  "devops",
  "ExperiencedDevs",
  "recruitinghell",
  "antiwork",
] as const;

// Negative keywords that indicate a red-flag post
const RED_FLAG_KEYWORDS = [
  "layoff", "laid off", "fired", "toxic", "worst company",
  "avoid", "scam", "ghost", "no reply", "salary delay",
  "delayed salary", "unpaid", "overwork", "burnout",
  "micromanage", "no work life balance", "fake job",
  "fake offer", "rescinded offer", "mass firing",
] as const;

// Positive keywords
const GREEN_FLAG_KEYWORDS = [
  "great company", "love working", "best place", "highly recommend",
  "good culture", "work life balance", "growth opportunity",
  "great management", "transparent", "well funded",
  "learning", "mentor", "inclusive", "remote friendly",
] as const;

// Max total raw samples stored
const MAX_RAW_SAMPLES = 20;

// --------------------------------------------------------------
// MAIN EXPORT
// --------------------------------------------------------------

export async function runSocialAgent(
  company: CompanyIdentity
): Promise<SocialAgentResult> {
  console.log(`[socialAgent] Starting for: ${company.name}`);

  try {
    const [redditResult, quoraResult, linkedinResult] = await Promise.allSettled([
      fetchRedditSignals(company),
      fetchQuoraSignals(company),
      fetchLinkedInPostSentiment(company),
    ]);

    const reddit  = redditResult.status  === "fulfilled" ? redditResult.value  : null;
    const quora   = quoraResult.status   === "fulfilled" ? quoraResult.value   : null;
    const linkedin = linkedinResult.status === "fulfilled" ? linkedinResult.value : null;

    // Merge raw samples across all sources
    const rawSamples: RawDataSample[] = [
      ...(reddit?.rawSamples   ?? []),
      ...(quora?.rawSamples    ?? []),
      ...(linkedin?.rawSamples ?? []),
    ].slice(0, MAX_RAW_SAMPLES);

    // Compute blended sentiment score (-1 to +1)
    const redditSentiment  = reddit?.sentimentScore   ?? null;
    const quoraSentiment   = quora?.sentimentScore    ?? null;
    const linkedinSentiment = linkedin?.sentimentScore ?? null;

    const blendedSentiment = weightedSentimentBlend([
      { score: redditSentiment,  weight: 0.60 }, // Reddit is most candid
      { score: quoraSentiment,   weight: 0.25 },
      { score: linkedinSentiment, weight: 0.15 },
    ]);

    return {
      status:                    AgentStatus.DONE,
      redditPostCount:           reddit?.postCount       ?? 0,
      redditSentimentScore:      redditSentiment,
      redditTopSignals:          reddit?.topSignals      ?? [],
      quoraSentimentScore:       quoraSentiment,
      linkedinRecentPostSentiment: linkedinSentiment,
      rawSamples,
      summary:                   summarizeSocial(rawSamples, blendedSentiment, reddit?.postCount ?? 0),
      sourcesChecked:            countSources(rawSamples),
      error:                     null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[socialAgent] Failed for ${company.name}:`, message);

    return {
      status:                    AgentStatus.FAILED,
      redditPostCount:           0,
      redditSentimentScore:      null,
      redditTopSignals:          [],
      quoraSentimentScore:       null,
      linkedinRecentPostSentiment: null,
      rawSamples:                [],
      summary:                   `Social research failed: ${message}`,
      sourcesChecked:            0,
      error:                     message,
    };
  }
}

// --------------------------------------------------------------
// REDDIT — Free search via Google News RSS (site:reddit.com)
// No API key required. Returns Reddit post titles + snippets.
// --------------------------------------------------------------

interface RedditSignals {
  postCount:     number;
  sentimentScore: number | null;
  topSignals:    string[];
  rawSamples:    RawDataSample[];
}

async function fetchRedditSignals(company: CompanyIdentity): Promise<RedditSignals> {
  const aliases = company.aliases ?? [];
  const nameTerms = [company.name, ...aliases.slice(0, 2)]
    .map((n) => `"${n}"`)
    .join(" OR ");

  // Build multiple queries targeting Reddit content
  const queries = [
    // General company mentions on Reddit
    `site:reddit.com ${nameTerms} work OR job OR employee OR salary OR culture`,
    // Negative signals
    `site:reddit.com ${nameTerms} layoff OR toxic OR scam OR avoid OR fired`,
    // Positive signals
    `site:reddit.com ${nameTerms} great company OR good culture OR recommend`,
  ];

  interface ScoredItem {
    title: string;
    snippet: string;
    link: string;
    date: string | null;
    score: number;
  }

  const allItems: ScoredItem[] = [];

  for (const query of queries) {
    try {
      const items = await searchWeb(query, {
        region: company.region,
        limit: 10,
      });

      for (const item of items) {
        const combinedText = `${item.title} ${item.snippet}`;
        const score = scoreTextSentiment(combinedText);
        allItems.push({ ...item, score });
      }

      await sleep(400); // Be gentle with Google
    } catch (err) {
      console.warn(`[socialAgent] Reddit RSS query failed: "${query}"`, err);
    }
  }

  // Deduplicate by link
  const seen = new Set<string>();
  const unique = allItems.filter((item) => {
    if (seen.has(item.link)) return false;
    seen.add(item.link);
    return true;
  });

  if (unique.length === 0) {
    return { postCount: 0, sentimentScore: null, topSignals: [], rawSamples: [] };
  }

  // Compute recency-weighted sentiment
  const sentimentScore = computeWeightedSentiment(unique);

  // Extract top signals (most mentioned red/green flag keywords)
  const topSignals = extractTopSignals(unique);

  // Build raw samples for "Dig Deeper"
  const rawSamples: RawDataSample[] = unique
    .sort((a, b) => Math.abs(b.score) - Math.abs(a.score)) // most opinionated first
    .slice(0, 10)
    .map((item) => ({
      source:    DataSource.REDDIT,
      excerpt:   truncate(`${item.title} — ${item.snippet}`, 280),
      url:       item.link,
      date:      item.date,
      sentiment: item.score > 0.1 ? "positive" : item.score < -0.1 ? "negative" : "neutral",
    }));

  return {
    postCount:     unique.length,
    sentimentScore,
    topSignals,
    rawSamples,
  };
}

// --------------------------------------------------------------
// QUORA — via Google News RSS proxy
// (Official Quora API is extremely limited for this use case)
// --------------------------------------------------------------

interface QuoraSignals {
  sentimentScore: number | null;
  rawSamples:     RawDataSample[];
}

async function fetchQuoraSignals(company: CompanyIdentity): Promise<QuoraSignals> {
  const queries = [
    `site:quora.com "${company.name}" work experience`,
    `site:quora.com "${company.name}" good place to work`,
  ];

  const rawSamples: RawDataSample[] = [];
  const sentimentScores: number[]   = [];

  for (const query of queries) {
    try {
      const items = await searchWeb(query, {
        region: company.region,
        limit: 5,
      });

      for (const item of items) {
        const snippet   = item.snippet;
        const sentiment = scoreTextSentiment(snippet);
        sentimentScores.push(sentiment);

        rawSamples.push({
          source:    DataSource.QUORA,
          excerpt:   truncate(snippet, 280),
          url:       item.link,
          date:      item.date,
          sentiment: sentiment > 0.1 ? "positive" : sentiment < -0.1 ? "negative" : "neutral",
        });
      }

      await sleep(400);
    } catch {
      // Non-fatal — continue with remaining queries
    }
  }

  const sentimentScore =
    sentimentScores.length > 0
      ? sentimentScores.reduce((a, b) => a + b, 0) / sentimentScores.length
      : null;

  return {
    sentimentScore,
    rawSamples: rawSamples.slice(0, 8),
  };
}

// --------------------------------------------------------------
// LINKEDIN — public post sentiment via Google News RSS
// (LinkedIn scraping is ToS risk — we use RSS as proxy in MVP)
// --------------------------------------------------------------

interface LinkedInSignals {
  sentimentScore: number | null;
  rawSamples:     RawDataSample[];
}

async function fetchLinkedInPostSentiment(
  company: CompanyIdentity
): Promise<LinkedInSignals> {
  const queries = [
    `site:linkedin.com "${company.name}" layoff OR "let go" OR "exciting news"`,
    `site:linkedin.com "${company.name}" hiring culture employees`,
  ];

  const rawSamples: RawDataSample[] = [];
  const sentimentScores: number[]   = [];

  for (const query of queries) {
    try {
      const items = await searchWeb(query, {
        region: company.region,
        limit: 5,
      });

      for (const item of items) {
        const snippet   = item.snippet;
        const sentiment = scoreTextSentiment(snippet);
        sentimentScores.push(sentiment);

        rawSamples.push({
          source:    DataSource.LINKEDIN,
          excerpt:   truncate(snippet, 280),
          url:       item.link,
          date:      item.date,
          sentiment: sentiment > 0.1 ? "positive" : sentiment < -0.1 ? "negative" : "neutral",
        });
      }

      await sleep(400);
    } catch {
      // Non-fatal
    }
  }

  const sentimentScore =
    sentimentScores.length > 0
      ? sentimentScores.reduce((a, b) => a + b, 0) / sentimentScores.length
      : null;

  return { sentimentScore, rawSamples: rawSamples.slice(0, 5) };
}

// --------------------------------------------------------------
// SENTIMENT SCORING — keyword-based heuristic
// Returns a score from -1 (very negative) to +1 (very positive)
// The LLM scoring engine does deeper analysis; this is a fast signal.
// --------------------------------------------------------------

function scoreTextSentiment(text: string): number {
  if (!text) return 0;
  const lower = text.toLowerCase();

  let score = 0;

  for (const kw of RED_FLAG_KEYWORDS) {
    if (lower.includes(kw)) score -= 0.3;
  }
  for (const kw of GREEN_FLAG_KEYWORDS) {
    if (lower.includes(kw)) score += 0.2;
  }

  // Intensifiers
  if (lower.includes("very") || lower.includes("extremely")) score *= 1.2;
  if (lower.includes("not ") || lower.includes("never"))     score *= -0.8;

  return Math.max(-1, Math.min(1, score));
}

interface ScoredItem {
  title:    string;
  snippet:  string;
  link:     string;
  date:     string | null;
  score:    number;
}

function computeWeightedSentiment(items: ScoredItem[]): number | null {
  if (items.length === 0) return null;

  let weightedSum = 0;
  let totalWeight = 0;

  for (const item of items) {
    const recency = getRecencyWeight(item.date);
    const weight = recency;

    weightedSum += item.score * weight;
    totalWeight += weight;
  }

  return totalWeight > 0
    ? Math.max(-1, Math.min(1, weightedSum / totalWeight))
    : null;
}

function extractTopSignals(items: ScoredItem[]): string[] {
  const signalCounts = new Map<string, number>();

  for (const item of items) {
    const text = `${item.title} ${item.snippet}`.toLowerCase();
    for (const kw of [...RED_FLAG_KEYWORDS, ...GREEN_FLAG_KEYWORDS]) {
      if (text.includes(kw)) {
        signalCounts.set(kw, (signalCounts.get(kw) ?? 0) + 1);
      }
    }
  }

  return [...signalCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([kw]) => kw);
}

// --------------------------------------------------------------
// SENTIMENT BLEND — weighted average across sources
// --------------------------------------------------------------

function weightedSentimentBlend(
  inputs: Array<{ score: number | null; weight: number }>
): number | null {
  const valid = inputs.filter((i) => i.score !== null);
  if (valid.length === 0) return null;

  const totalWeight = valid.reduce((s, i) => s + i.weight, 0);
  const weightedSum = valid.reduce((s, i) => s + i.score! * i.weight, 0);

  return Math.max(-1, Math.min(1, weightedSum / totalWeight));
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

function summarizeSocial(
  samples: RawDataSample[],
  sentiment: number | null,
  redditPostCount: number
): string {
  if (samples.length === 0) return "No public social posts were found across Reddit, Quora, and LinkedIn search.";
  const label =
    sentiment == null ? "mixed/unknown" :
    sentiment > 0.2 ? "positive" :
    sentiment < -0.2 ? "negative" :
    "neutral";
  return `${samples.length} social samples checked; Reddit mentions: ${redditPostCount}; blended sentiment is ${label}.`;
}

function countSources(samples: RawDataSample[]): number {
  return new Set(samples.map((sample) => sample.source)).size;
}
