// ==============================================================
// CompanyScore — Hiring Agent
//
// Detects hiring health signals from:
//   • LinkedIn Jobs     — via Google CSE proxy
//   • Indeed            — via Google CSE proxy
//   • Naukri (India)    — via Google CSE proxy
//   • Company website   — careers page scrape (Playwright fallback)
//
// Signals computed:
//   • Total open roles
//   • Hiring trend (growing / stable / freezing)
//   • Tech role ratio
//   • Ghost jobs (JDs live > 90 days)
//   • Role-business mismatch (e.g. 20 sales roles, 0 engineers)
//   • Oldest job posting age in days
// ==============================================================

import axios from "axios";
import * as cheerio from "cheerio";
import { chromium } from "playwright";

import {
  AgentStatus,
  DataSource,
  type HiringAgentResult,
  type CompanyIdentity,
  type RawDataSample,
} from "@companyscore/shared-types";

import { HIRING } from "../scoring/rubric.js";
import { searchWeb, type FreeSearchItem } from "../search/freeSearch.js";

// --------------------------------------------------------------
// CONFIG
// --------------------------------------------------------------

const USE_PROXIES        = process.env.SCRAPING_USE_PROXIES === "true";
const PLAYWRIGHT_TIMEOUT = parseInt(process.env.PLAYWRIGHT_TIMEOUT_MS ?? "30000");

const TECH_ROLE_KEYWORDS = [
  "engineer", "developer", "devops", "sre", "data scientist", "ml engineer",
  "backend", "frontend", "fullstack", "full stack", "software", "architect",
  "qa", "security", "cloud", "platform", "infrastructure", "mobile",
  "android", "ios", "ai", "machine learning", "data analyst",
] as const;

const DESIGN_ROLE_KEYWORDS = [
  "designer", "design", "ux", "ui", "product designer", "visual designer",
] as const;

const NON_TECH_ROLE_KEYWORDS = [
  "sales", "marketing", "hr", "recruiter", "operations", "finance",
  "account", "customer success", "support", "legal", "content", "growth",
  "partnerships", "procurement", "admin", "executive", "strategy",
  "communications", "pr", "brand",
] as const;

const SALES_ROLE_KEYWORDS = [
  "sales", "business development", "account executive", "account manager",
  "bdr", "sdr", "revenue", "growth", "partnerships",
] as const;

const GHOST_JOB_PATTERNS = [
  /talent pool/i,
  /pipeline/i,
  /future opportunities/i,
  /general application/i,
  /spontaneous application/i,
];

const MAX_CSE_RESULTS = 10;

// --------------------------------------------------------------
// TYPES
// --------------------------------------------------------------

interface JobListing {
  title:      string;
  company:    string;
  location:   string;
  source:     DataSource;
  url:        string | null;
  postedDate: string | null;
  snippet:    string;
}

// --------------------------------------------------------------
// MAIN EXPORT
// --------------------------------------------------------------

export async function runHiringAgent(
  company: CompanyIdentity
): Promise<HiringAgentResult> {
  console.log(`[hiringAgent] Starting for: ${company.name}`);

  try {
    const [linkedinResult, indeedResult, naukriResult, careersResult] =
      await Promise.allSettled([
        fetchLinkedInJobs(company),
        fetchIndeedJobs(company),
        company.region === "IN" ? fetchNaukriJobs(company) : Promise.resolve([]),
        company.website ? fetchCareersPage(company) : Promise.resolve([]),
      ]);

    const linkedinJobs = linkedinResult.status === "fulfilled" ? linkedinResult.value : [];
    const indeedJobs   = indeedResult.status   === "fulfilled" ? indeedResult.value   : [];
    const naukriJobs   = naukriResult.status   === "fulfilled" ? naukriResult.value   : [];
    const careersJobs  = careersResult.status  === "fulfilled" ? careersResult.value  : [];

    const allJobs = deduplicateJobs([
      ...linkedinJobs,
      ...indeedJobs,
      ...naukriJobs,
      ...careersJobs,
    ]);

    if (allJobs.length === 0) {
      return buildResult(AgentStatus.DONE, {
        totalOpenRoles: 0, hiringTrend: "freezing",
        techRoleRatio: null, ghostJobsDetected: 0,
        roleMismatchDetected: false, oldestJobPostingDays: null, rawSamples: [],
        technicalRoles: { count: 0, topTitles: [], departments: [] },
        nonTechnicalRoles: { count: 0, topTitles: [], departments: [] },
        designRoles: { count: 0, topTitles: [] },
        hiringSource: null,
        rolesLastUpdated: new Date().toISOString(),
        jobsPageUrl: guessJobsPageUrl(company),
      });
    }

    const techRoleRatio      = computeTechRoleRatio(allJobs);
    const ghostJobsDetected  = detectGhostJobs(allJobs);
    const roleMismatch       = detectRoleMismatch(allJobs, company);
    const oldestPostingDays  = computeOldestPostingDays(allJobs);
    const hiringTrend        = deriveHiringTrend(allJobs, ghostJobsDetected);
    const roleBreakdown      = computeRoleBreakdown(allJobs);
    const hiringSource       = pickHiringSource(allJobs);
    const rolesLastUpdated   = new Date().toISOString();
    const jobsPageUrl        = pickJobsPageUrl(allJobs, company);

    const rawSamples: RawDataSample[] = allJobs
      .sort((a, b) => {
        if (!a.postedDate && !b.postedDate) return 0;
        if (!a.postedDate) return 1;
        if (!b.postedDate) return -1;
        return new Date(b.postedDate).getTime() - new Date(a.postedDate).getTime();
      })
      .slice(0, 15)
      .map((job) => ({
        source:    job.source,
        excerpt:   truncate(`${job.title} — ${job.location} — ${job.snippet}`, 280),
        url:       job.url,
        date:      job.postedDate,
        sentiment: "neutral" as const,
      }));

    return buildResult(AgentStatus.DONE, {
      totalOpenRoles: allJobs.length, hiringTrend, techRoleRatio,
      ghostJobsDetected, roleMismatchDetected: roleMismatch,
      oldestJobPostingDays: oldestPostingDays, rawSamples,
      technicalRoles: roleBreakdown.technicalRoles,
      nonTechnicalRoles: roleBreakdown.nonTechnicalRoles,
      designRoles: roleBreakdown.designRoles,
      hiringSource,
      rolesLastUpdated,
      jobsPageUrl,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[hiringAgent] Failed for ${company.name}:`, message);
    return buildResult(AgentStatus.FAILED, {
      totalOpenRoles: null, hiringTrend: "unknown", techRoleRatio: null,
      ghostJobsDetected: 0, roleMismatchDetected: false,
      oldestJobPostingDays: null, rawSamples: [], error: message,
      technicalRoles: null,
      nonTechnicalRoles: null,
      designRoles: null,
      hiringSource: null,
      rolesLastUpdated: new Date().toISOString(),
      jobsPageUrl: guessJobsPageUrl(company),
    });
  }
}

// --------------------------------------------------------------
// LINKEDIN JOBS — via Google CSE
// --------------------------------------------------------------

async function fetchLinkedInJobs(company: CompanyIdentity): Promise<JobListing[]> {
  return searchJobBoard(company, DataSource.LINKEDIN, [
    `site:linkedin.com/jobs/view "${company.name}"`,
    `site:linkedin.com/jobs "${company.name}" hiring jobs`,
    `"${company.name}" "LinkedIn" "jobs"`,
  ]);
}

// --------------------------------------------------------------
// INDEED — via Google CSE
// --------------------------------------------------------------

async function fetchIndeedJobs(company: CompanyIdentity): Promise<JobListing[]> {
  return searchJobBoard(company, DataSource.INDEED, [
    `site:indeed.com "${company.name}" jobs`,
    `site:indeed.com "${company.name}" careers hiring`,
  ]);
}

// --------------------------------------------------------------
// NAUKRI — India-specific via Google CSE
// --------------------------------------------------------------

async function fetchNaukriJobs(company: CompanyIdentity): Promise<JobListing[]> {
  return searchJobBoard(company, DataSource.NAUKRI, [
    `site:naukri.com "${company.name}" jobs`,
    `site:naukri.com "${company.name}" hiring openings`,
  ]);
}

async function searchJobBoard(
  company: CompanyIdentity,
  source: DataSource,
  queries: string[]
): Promise<JobListing[]> {
  const jobs: JobListing[] = [];

  for (const query of queries) {
    try {
      const items = await searchWeb(query, {
        region: company.region,
        limit: MAX_CSE_RESULTS,
      });

      for (const item of items) {
        const job = parseSearchResultJob(item, company, source);
        if (job) jobs.push(job);
      }

      await sleep(250);
    } catch (err) {
      console.warn(`[hiringAgent] Job search failed for "${query}":`, err);
    }
  }

  return deduplicateJobs(jobs).slice(0, 20);
}

function parseSearchResultJob(
  item: FreeSearchItem,
  company: CompanyIdentity,
  source: DataSource
): JobListing | null {
  const text = `${item.title} ${item.snippet}`;
  if (!looksLikeJobResult(text, source)) return null;

  const title = extractSearchJobTitle(item.title, company.name, source) ?? extractJobTitle(text);
  if (!title) return null;

  return {
    title,
    company: company.name,
    location: extractLocation(text),
    source,
    url: item.link,
    postedDate: item.date ?? extractRelativeDate(item.snippet),
    snippet: truncate(item.snippet || item.title, 220),
  };
}

function looksLikeJobResult(text: string, source: DataSource): boolean {
  const lower = text.toLowerCase();
  const sourceOk =
    source === DataSource.LINKEDIN ? lower.includes("linkedin") :
    source === DataSource.INDEED ? lower.includes("indeed") :
    source === DataSource.NAUKRI ? lower.includes("naukri") :
    true;

  const jobWords =
    /job|jobs|career|careers|opening|openings|hiring|apply|recruit|vacancy|role/i.test(text);
  const reviewNoise = /reviews?|salary estimates?|interview questions?|photos/i.test(text);

  return sourceOk && jobWords && !reviewNoise;
}

function extractSearchJobTitle(
  title: string,
  companyName: string,
  source: DataSource
): string | null {
  const sourceName =
    source === DataSource.LINKEDIN ? "LinkedIn" :
    source === DataSource.INDEED ? "Indeed" :
    source === DataSource.NAUKRI ? "Naukri" :
    "";

  const companyPattern = new RegExp(`\\s+(at|with)\\s+${escapeRegExp(companyName)}.*$`, "i");
  const cleaned = title
    .replace(companyPattern, "")
    .replace(new RegExp(`\\s*[-|]\\s*.*${sourceName}.*$`, "i"), "")
    .replace(/\s*[-|]\s*(jobs?|careers?|openings?).*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (/^\d+\s+/.test(cleaned)) return null;
  if (/^(jobs?|careers?|openings?|hiring)$/i.test(cleaned)) return null;
  return extractJobTitle(cleaned);
}

// --------------------------------------------------------------
// COMPANY CAREERS PAGE — direct scrape (most accurate for ghost jobs)
// --------------------------------------------------------------

async function fetchCareersPage(company: CompanyIdentity): Promise<JobListing[]> {
  if (!company.website) return [];

  const careersUrls = [
    `${company.website}/careers`, `${company.website}/jobs`,
    `${company.website}/about/careers`, `${company.website}/work-with-us`,
  ];

  for (const url of careersUrls) {
    try {
      const res  = await axios.get(url, {
        timeout: 10_000,
        headers: { "User-Agent": "Mozilla/5.0 (compatible; CompanyScore/1.0)" },
        maxRedirects: 5,
      });
      const jobs = parseCareersPageHTML(res.data, url, company.name);
      if (jobs.length > 0) return jobs;
    } catch { /* try next URL */ }
  }

  // Fallback: Playwright for JS-rendered pages
  return await scrapeWithPlaywright(careersUrls[0], company.name);
}

function parseCareersPageHTML(html: string, sourceUrl: string, companyName: string): JobListing[] {
  const $ = cheerio.load(html);
  const jobs: JobListing[] = [];
  const selectors = [
    "[class*='job-listing']", "[class*='job-card']", "[class*='position']",
    "[class*='opening']", "[class*='role']", "li[class*='job']",
    "article[class*='job']", "tr[class*='job']",
  ];

  for (const selector of selectors) {
    $(selector).each((_, el) => {
      const text  = $(el).text().trim();
      const link  = $(el).find("a").first().attr("href") ?? null;
      const title = extractJobTitle(text);
      if (title && text.length < 500) {
        jobs.push({
          title, company: companyName,
          location: extractLocation(text),
          source: DataSource.LINKEDIN,
          url: link ? new URL(link, sourceUrl).href : sourceUrl,
          postedDate: null,
          snippet: truncate(text, 200),
        });
      }
    });
    if (jobs.length > 0) break;
  }
  return jobs.slice(0, 20);
}

async function scrapeWithPlaywright(url: string, companyName: string): Promise<JobListing[]> {
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
      ...(USE_PROXIES && process.env.BRIGHTDATA_PROXY_URL
        ? { proxy: { server: process.env.BRIGHTDATA_PROXY_URL } } : {}),
    });
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: "networkidle", timeout: PLAYWRIGHT_TIMEOUT });
    await page.waitForSelector(
      "[class*='job'], [class*='position'], [class*='opening']",
      { timeout: 5_000 }
    ).catch(() => null);
    const html = await page.content();
    return parseCareersPageHTML(html, url, companyName);
  } catch (err) {
    console.warn(`[hiringAgent] Playwright failed for ${url}:`, err);
    return [];
  } finally {
    await browser?.close();
  }
}

// --------------------------------------------------------------
// SIGNAL COMPUTATION
// --------------------------------------------------------------

function computeTechRoleRatio(jobs: JobListing[]): number | null {
  if (jobs.length === 0) return null;
  const count = jobs.filter((j) =>
    TECH_ROLE_KEYWORDS.some((kw) => j.title.toLowerCase().includes(kw))
  ).length;
  return count / jobs.length;
}

function detectGhostJobs(jobs: JobListing[]): number {
  return jobs.filter((job) => {
    if (GHOST_JOB_PATTERNS.some((p) => p.test(job.title))) return true;
    if (!job.postedDate) return false;
    const ageDays = (Date.now() - new Date(job.postedDate).getTime()) / (1000 * 60 * 60 * 24);
    return ageDays > HIRING.GHOST_JOB_DAYS;
  }).length;
}

function detectRoleMismatch(jobs: JobListing[], company: CompanyIdentity): boolean {
  if (jobs.length < 5) return false;
  const techCount  = jobs.filter((j) => TECH_ROLE_KEYWORDS.some((kw) => j.title.toLowerCase().includes(kw))).length;
  const salesCount = jobs.filter((j) => SALES_ROLE_KEYWORDS.some((kw) => j.title.toLowerCase().includes(kw))).length;
  const claimsTech = /tech|software|saas|ai|data|platform/i.test(company.industry ?? "");
  if (claimsTech && techCount === 0 && salesCount > 3) return true;
  const dominantRatio = Math.max(techCount, salesCount) / jobs.length;
  return dominantRatio > 0.8 && jobs.length > 5;
}

function computeOldestPostingDays(jobs: JobListing[]): number | null {
  const dated = jobs.filter((j) => j.postedDate !== null);
  if (dated.length === 0) return null;
  const oldest = Math.max(...dated.map(
    (j) => (Date.now() - new Date(j.postedDate!).getTime()) / (1000 * 60 * 60 * 24)
  ));
  return Math.round(oldest);
}

function deriveHiringTrend(jobs: JobListing[], ghostCount: number): HiringAgentResult["hiringTrend"] {
  const total = jobs.length;
  if (total === 0 || total < HIRING.MIN_ACTIVE_ROLES)      return "freezing";
  if (ghostCount > 0 && ghostCount / total > 0.5)          return "freezing";
  if (total >= 10)                                          return "growing";
  return "stable";
}

function computeRoleBreakdown(jobs: JobListing[]): {
  technicalRoles: NonNullable<HiringAgentResult["technicalRoles"]>;
  nonTechnicalRoles: NonNullable<HiringAgentResult["nonTechnicalRoles"]>;
  designRoles: NonNullable<HiringAgentResult["designRoles"]>;
} {
  const technicalTitles: string[] = [];
  const businessTitles: string[] = [];
  const designTitles: string[] = [];

  for (const j of jobs) {
    const title = j.title.trim();
    const t = title.toLowerCase();

    const isDesign = DESIGN_ROLE_KEYWORDS.some((kw) => t.includes(kw));
    const isTech = TECH_ROLE_KEYWORDS.some((kw) => t.includes(kw));
    const isNonTech = NON_TECH_ROLE_KEYWORDS.some((kw) => t.includes(kw));

    if (isDesign) designTitles.push(title);
    else if (isTech) technicalTitles.push(title);
    else if (isNonTech) businessTitles.push(title);
    else businessTitles.push(title);
  }

  const technicalDepartments = inferTechDepartments(technicalTitles);
  const nonTechnicalDepartments = inferBusinessDepartments(businessTitles);

  return {
    technicalRoles: {
      count: technicalTitles.length,
      topTitles: topKTitles(technicalTitles, 5),
      departments: technicalDepartments,
    },
    nonTechnicalRoles: {
      count: businessTitles.length,
      topTitles: topKTitles(businessTitles, 5),
      departments: nonTechnicalDepartments,
    },
    designRoles: {
      count: designTitles.length,
      topTitles: topKTitles(designTitles, 5),
    },
  };
}

function topKTitles(titles: string[], k: number): string[] {
  const freq = new Map<string, number>();
  for (const t of titles) freq.set(t, (freq.get(t) ?? 0) + 1);
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, k)
    .map(([t]) => t);
}

function inferTechDepartments(titles: string[]): string[] {
  const set = new Set<string>();
  for (const title of titles) {
    const t = title.toLowerCase();
    if (/data|ml|ai|analyst|scientist/.test(t)) set.add("Data & AI");
    else if (/devops|sre|platform|infrastructure|cloud/.test(t)) set.add("DevOps");
    else if (/security|cyber/.test(t)) set.add("Security");
    else if (/qa|test/.test(t)) set.add("QA");
    else if (/mobile|android|ios/.test(t)) set.add("Mobile");
    else set.add("Engineering");
  }
  return [...set].slice(0, 5);
}

function inferBusinessDepartments(titles: string[]): string[] {
  const set = new Set<string>();
  for (const title of titles) {
    const t = title.toLowerCase();
    if (/sales|account|revenue|bdr|sdr/.test(t)) set.add("Sales");
    else if (/marketing|brand|pr|communications/.test(t)) set.add("Marketing");
    else if (/hr|recruit/.test(t)) set.add("HR");
    else if (/finance|accounting/.test(t)) set.add("Finance");
    else if (/support|customer success|cs/.test(t)) set.add("Customer Success");
    else if (/legal/.test(t)) set.add("Legal");
    else set.add("Operations");
  }
  return [...set].slice(0, 5);
}

function pickHiringSource(jobs: JobListing[]): string {
  const freq = new Map<DataSource, number>();
  for (const j of jobs) freq.set(j.source, (freq.get(j.source) ?? 0) + 1);
  const top = [...freq.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return top ? String(top) : "Unknown";
}

function pickJobsPageUrl(jobs: JobListing[], company: CompanyIdentity): string {
  // Prefer an explicit job listing URL from the dominant source.
  const top = jobs.find((j) => !!j.url)?.url;
  if (top) return top;
  return guessJobsPageUrl(company);
}

function guessJobsPageUrl(company: CompanyIdentity): string {
  const q = encodeURIComponent(company.name);
  if (company.region === "IN") {
    return `https://www.naukri.com/${q}-jobs`;
  }
  return `https://www.linkedin.com/jobs/search/?keywords=${q}`;
}

// --------------------------------------------------------------
// DEDUPLICATION & PARSING HELPERS
// --------------------------------------------------------------

function deduplicateJobs(jobs: JobListing[]): JobListing[] {
  const seen = new Set<string>();
  return jobs.filter((job) => {
    const key = `${job.title.toLowerCase().trim()}|${job.source}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function extractJobTitle(text: string): string | null {
  const cleaned = text
    .replace(/\s*[-|–]\s*(remote|hybrid|on.?site|full.?time|part.?time).*/i, "")
    .replace(/\s+at\s+.+$/i, "")
    .replace(/\s*\|\s*.+$/, "")
    .trim();
  if (cleaned.length < 3 || cleaned.length > 80) return null;
  return cleaned;
}

function extractLocation(text: string): string {
  const match = text.match(
    /\b(remote|bangalore|bengaluru|mumbai|delhi|hyderabad|chennai|pune|india|london|new york|san francisco|austin|berlin|paris|toronto|singapore)\b/i
  );
  return match ? match[1] : "Unknown";
}

function extractPostedDate(item: Record<string, unknown>): string | null {
  const pagemap  = item.pagemap as Record<string, unknown[]> | undefined;
  const metatags = pagemap?.metatags?.[0] as Record<string, string> | undefined;
  const raw = metatags?.["article:published_time"] ?? metatags?.["datePosted"] ?? null;
  if (!raw) return null;
  try {
    const d = new Date(raw);
    return isNaN(d.getTime()) ? null : d.toISOString();
  } catch { return null; }
}

function extractRelativeDate(text: string): string | null {
  const match = text.match(/\b(\d+)\s+(day|week|month|year)s?\s+ago\b/i);
  if (!match) return null;
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  const days =
    unit === "day" ? value :
    unit === "week" ? value * 7 :
    unit === "month" ? value * 30 :
    value * 365;
  return new Date(Date.now() - days * 86400000).toISOString();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + "…" : text;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface BuildResultOptions {
  totalOpenRoles:       number | null;
  hiringTrend:          HiringAgentResult["hiringTrend"];
  techRoleRatio:        number | null;
  ghostJobsDetected:    number;
  roleMismatchDetected: boolean;
  oldestJobPostingDays: number | null;
  rawSamples:           RawDataSample[];
  technicalRoles?:      HiringAgentResult["technicalRoles"];
  nonTechnicalRoles?:   HiringAgentResult["nonTechnicalRoles"];
  designRoles?:         HiringAgentResult["designRoles"];
  hiringSource?:        string | null;
  rolesLastUpdated?:    string | null;
  jobsPageUrl?:         string | null;
  error?:               string;
}

function buildResult(status: AgentStatus, opts: BuildResultOptions): HiringAgentResult {
  return {
    status,
    totalOpenRoles:       opts.totalOpenRoles,
    techRoleRatio:        opts.techRoleRatio,
    hiringTrend:          opts.hiringTrend,
    ghostJobsDetected:    opts.ghostJobsDetected,
    roleMismatchDetected: opts.roleMismatchDetected,
    oldestJobPostingDays: opts.oldestJobPostingDays,
    rawSamples:           opts.rawSamples,
    technicalRoles:       opts.technicalRoles ?? null,
    nonTechnicalRoles:    opts.nonTechnicalRoles ?? null,
    designRoles:          opts.designRoles ?? null,
    hiringSource:         opts.hiringSource ?? null,
    rolesLastUpdated:     opts.rolesLastUpdated ?? null,
    jobsPageUrl:          opts.jobsPageUrl ?? null,
    summary:              summarizeHiring(opts),
    sourcesChecked:       countSources(opts.rawSamples),
    error:                opts.error ?? null,
  };
}

function summarizeHiring(opts: BuildResultOptions): string {
  if (opts.error) return `Hiring research failed: ${opts.error}`;
  if (opts.totalOpenRoles == null) return "Hiring data was not available from public sources.";
  if (opts.totalOpenRoles === 0) return "No public open roles were found across job boards and careers pages.";
  const tech = opts.technicalRoles?.count ?? 0;
  const business = opts.nonTechnicalRoles?.count ?? 0;
  return `${opts.totalOpenRoles} public roles found; trend looks ${opts.hiringTrend}. Tech: ${tech}, business/non-tech: ${business}.`;
}

function countSources(samples: RawDataSample[]): number {
  return new Set(samples.map((sample) => sample.source)).size;
}
