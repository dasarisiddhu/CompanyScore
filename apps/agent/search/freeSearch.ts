import axios from "axios";
import * as cheerio from "cheerio";

import type {
  DisambiguationCandidate,
  Region,
} from "@companyscore/shared-types";

export interface FreeSearchItem {
  title: string;
  snippet: string;
  link: string;
  date: string | null;
}

interface WikidataSearchResult {
  id: string;
  label?: string;
  description?: string;
  concepturi?: string;
}

interface WikidataEntity {
  labels?: { en?: { value?: string } };
  descriptions?: { en?: { value?: string } };
  claims?: {
    P856?: Array<{
      mainsnak?: {
        datavalue?: {
          value?: string;
        };
      };
    }>;
  };
}

const NEWS_REGION: Record<Region, { hl: string; gl: string; ceid: string }> = {
  IN: { hl: "en-IN", gl: "IN", ceid: "IN:en" },
  UK: { hl: "en-GB", gl: "GB", ceid: "GB:en" },
  US: { hl: "en-US", gl: "US", ceid: "US:en" },
  GLOBAL: { hl: "en-US", gl: "US", ceid: "US:en" },
};

const BING_REGION: Record<Region, string> = {
  IN: "en-IN",
  UK: "en-GB",
  US: "en-US",
  GLOBAL: "en-US",
};

export async function searchGoogleNewsRss(
  query: string,
  opts: { region?: Region; limit?: number } = {}
): Promise<FreeSearchItem[]> {
  const region = opts.region ?? "GLOBAL";
  const settings = NEWS_REGION[region] ?? NEWS_REGION.GLOBAL;
  const url = new URL("https://news.google.com/rss/search");
  url.searchParams.set("q", query);
  url.searchParams.set("hl", settings.hl);
  url.searchParams.set("gl", settings.gl);
  url.searchParams.set("ceid", settings.ceid);

  const res = await axios.get(url.toString(), {
    timeout: 12_000,
    headers: {
      "User-Agent": "CompanyScore/1.0 (+https://companyscore.dev)",
      Accept: "application/rss+xml, application/xml, text/xml",
    },
  });

  const $ = cheerio.load(res.data as string, { xmlMode: true });
  const items: FreeSearchItem[] = [];

  $("item").each((_, el) => {
    const title = $(el).find("title").first().text().trim();
    const link = $(el).find("link").first().text().trim();
    const description = $(el).find("description").first().text().trim();
    const pubDate = $(el).find("pubDate").first().text().trim();
    const date = pubDate ? new Date(pubDate).toISOString() : null;

    if (title && link) {
      items.push({
        title,
        link,
        snippet: stripHtml(description),
        date,
      });
    }
  });

  return items.slice(0, opts.limit ?? 10);
}

export async function searchWeb(
  query: string,
  opts: { region?: Region; limit?: number } = {}
): Promise<FreeSearchItem[]> {
  const limit = opts.limit ?? 10;
  const region = opts.region ?? "GLOBAL";
  const results: FreeSearchItem[] = [];
  const seen = new Set<string>();

  const add = (items: FreeSearchItem[]) => {
    for (const item of items) {
      const key = normaliseUrl(item.link);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      results.push(item);
      if (results.length >= limit) break;
    }
  };

  try {
    add(await searchDuckDuckGoHtml(query, limit));
  } catch (err) {
    console.warn(`[freeSearch] DuckDuckGo failed for "${query}":`, err);
  }

  if (results.length < Math.min(4, limit)) {
    try {
      add(await searchBingHtml(query, region, limit - results.length));
    } catch (err) {
      console.warn(`[freeSearch] Bing failed for "${query}":`, err);
    }
  }

  return results.slice(0, limit);
}

export async function searchWikidataCompanies(
  name: string,
  region: Region = "GLOBAL",
  limit = 6
): Promise<DisambiguationCandidate[]> {
  const searchUrl = new URL("https://www.wikidata.org/w/api.php");
  searchUrl.searchParams.set("action", "wbsearchentities");
  searchUrl.searchParams.set("search", name);
  searchUrl.searchParams.set("language", "en");
  searchUrl.searchParams.set("format", "json");
  searchUrl.searchParams.set("limit", String(limit));

  const searchRes = await axios.get(searchUrl.toString(), {
    timeout: 8_000,
    headers: { "User-Agent": "CompanyScore/1.0 (+https://companyscore.dev)" },
  });

  const results = (searchRes.data?.search ?? []) as WikidataSearchResult[];
  const ids = results.map((item) => item.id).filter(Boolean);
  if (!ids.length) return [];

  const entityUrl = new URL("https://www.wikidata.org/w/api.php");
  entityUrl.searchParams.set("action", "wbgetentities");
  entityUrl.searchParams.set("ids", ids.join("|"));
  entityUrl.searchParams.set("props", "claims|descriptions|labels");
  entityUrl.searchParams.set("languages", "en");
  entityUrl.searchParams.set("format", "json");

  const entityRes = await axios.get(entityUrl.toString(), {
    timeout: 8_000,
    headers: { "User-Agent": "CompanyScore/1.0 (+https://companyscore.dev)" },
  });

  const entities = (entityRes.data?.entities ?? {}) as Record<string, WikidataEntity>;

  return results
    .map((result, index) => {
      const entity = entities[result.id];
      const officialWebsite = entity?.claims?.P856?.[0]?.mainsnak?.datavalue?.value ?? null;
      const domain = officialWebsite ? extractDomain(officialWebsite) : null;
      const label = entity?.labels?.en?.value ?? result.label ?? name;
      const description =
        entity?.descriptions?.en?.value ?? result.description ?? "Wikidata entity";

      return {
        id: `wikidata_${result.id}`,
        name: label,
        domain: domain ?? "",
        snippet: description.slice(0, 200),
        sourceUrl: officialWebsite ?? result.concepturi ?? `https://www.wikidata.org/wiki/${result.id}`,
        confidence: domain ? Math.max(0.45, 0.82 - index * 0.08) : Math.max(0.3, 0.55 - index * 0.06),
        region,
      } satisfies DisambiguationCandidate;
    })
    .filter((candidate) => isLikelyCompanyCandidate(candidate, name));
}

export async function buildCandidateFromWebsite(
  domain: string,
  fallbackName: string,
  region: Region = "GLOBAL"
): Promise<DisambiguationCandidate | null> {
  const cleanDomain = domain.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
  const urls = [`https://${cleanDomain}`, `http://${cleanDomain}`];

  for (const url of urls) {
    try {
      const res = await axios.get(url, {
        timeout: 8_000,
        maxRedirects: 5,
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; CompanyScore/1.0)",
          Accept: "text/html",
        },
      });

      const $ = cheerio.load(res.data as string);
      const title = $("title").first().text().trim();
      const description =
        $("meta[name='description']").attr("content") ??
        $("meta[property='og:description']").attr("content") ??
        "";

      return {
        id: `website_${cleanDomain}`,
        name: cleanTitle(title, fallbackName),
        domain: cleanDomain,
        snippet: description.slice(0, 200),
        sourceUrl: url,
        confidence: 0.78,
        region,
      };
    } catch {
      // Try the next scheme.
    }
  }

  return null;
}

export function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function isLikelyCompanyCandidate(
  candidate: DisambiguationCandidate,
  query: string
): boolean {
  const haystack = `${candidate.name} ${candidate.snippet}`.toLowerCase();
  const queryToken = query.toLowerCase().split(/\s+/)[0] ?? "";
  const orgWords = /company|business|corporation|software|technology|startup|platform|manufacturer|enterprise|bank|retail|services|organization|organisation/i;
  return candidate.domain.length > 0 || haystack.includes(queryToken) || orgWords.test(haystack);
}

function cleanTitle(title: string, fallback: string): string {
  const cleaned = title
    .split(" - ")[0]
    .split(" | ")[0]
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || fallback;
}

function stripHtml(text: string): string {
  return cheerio.load(text).text().replace(/\s+/g, " ").trim();
}

async function searchDuckDuckGoHtml(query: string, limit: number): Promise<FreeSearchItem[]> {
  const res = await axios.get("https://duckduckgo.com/html/", {
    params: { q: query },
    timeout: 12_000,
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; CompanyScore/1.0)",
      Accept: "text/html,application/xhtml+xml",
    },
  });

  const $ = cheerio.load(res.data as string);
  const items: FreeSearchItem[] = [];

  $(".result").each((_, el) => {
    if (items.length >= limit) return false;
    const title = $(el).find(".result__a").first().text().trim();
    const href = $(el).find(".result__a").first().attr("href") ?? "";
    const snippet = $(el).find(".result__snippet").first().text().trim();
    const link = unwrapDuckDuckGoUrl(href);

    if (title && link) {
      items.push({
        title: cleanResultText(title),
        link,
        snippet: cleanResultText(snippet),
        date: extractDateFromText(snippet),
      });
    }
  });

  return items;
}

async function searchBingHtml(
  query: string,
  region: Region,
  limit: number
): Promise<FreeSearchItem[]> {
  const res = await axios.get("https://www.bing.com/search", {
    params: { q: query, mkt: BING_REGION[region] ?? BING_REGION.GLOBAL },
    timeout: 12_000,
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; CompanyScore/1.0)",
      Accept: "text/html,application/xhtml+xml",
    },
  });

  const $ = cheerio.load(res.data as string);
  const items: FreeSearchItem[] = [];

  $("#b_results .b_algo").each((_, el) => {
    if (items.length >= limit) return false;
    const anchor = $(el).find("h2 a").first();
    const title = anchor.text().trim();
    const link = anchor.attr("href") ?? "";
    const snippet = $(el).find(".b_caption p").first().text().trim();

    if (title && link) {
      items.push({
        title: cleanResultText(title),
        link,
        snippet: cleanResultText(snippet),
        date: extractDateFromText(snippet),
      });
    }
  });

  return items;
}

function unwrapDuckDuckGoUrl(href: string): string {
  if (!href) return "";
  try {
    const url = href.startsWith("//")
      ? new URL(`https:${href}`)
      : href.startsWith("/")
        ? new URL(`https://duckduckgo.com${href}`)
        : new URL(href);
    const uddg = url.searchParams.get("uddg");
    return uddg ? decodeURIComponent(uddg) : url.href;
  } catch {
    return href;
  }
}

function normaliseUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    return parsed.href.replace(/\/$/, "");
  } catch {
    return url.trim();
  }
}

function cleanResultText(text: string): string {
  return stripHtml(text).replace(/\s+/g, " ").trim();
}

function extractDateFromText(text: string): string | null {
  const lower = text.toLowerCase();
  const relative = lower.match(/\b(\d+)\s+(day|week|month|year)s?\s+ago\b/);
  if (relative) {
    const value = Number(relative[1]);
    const unit = relative[2];
    const days =
      unit === "day" ? value :
      unit === "week" ? value * 7 :
      unit === "month" ? value * 30 :
      value * 365;
    return new Date(Date.now() - days * 86400000).toISOString();
  }

  const absolute = text.match(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}\b/i);
  if (absolute) {
    const date = new Date(absolute[0]);
    return isNaN(date.getTime()) ? null : date.toISOString();
  }

  return null;
}
