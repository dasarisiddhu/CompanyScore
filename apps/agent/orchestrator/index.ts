// ==============================================================
// CompanyScore — Orchestrator
//
// Coordinates all 5 sub-agents in parallel and pipes results
// into the scoring engine. Emits SSE progress events throughout.
//
// Flow:
//   1. Disambiguate company name → CompanyIdentity
//   2. Dispatch all 5 agents via BullMQ (parallel)
//   3. Collect results as they complete
//   4. Run scoring engine on merged results
//   5. Persist final report to Postgres + Redis cache
//   6. Emit `report:ready` SSE event
// ==============================================================

import { EventEmitter } from "events";

import {
  ReportStatus,
  AgentStatus,
  type CompanyIdentity,
  type AgentResults,
  type CompanyReport,
  type SSEEvent,
  type SearchRequest,
  type DisambiguationCandidate,
  type SourceSummary,
  type RawDataSample,
  DataSource,
} from "@companyscore/shared-types";

import { runGovAgent }     from "../agents/govAgent.js";
import { runSocialAgent }  from "../agents/socialAgent.js";
import { runWebAgent }     from "../agents/webAgent.js";
import { runLayoffAgent }  from "../agents/layoffAgent.js";
import { runHiringAgent }  from "../agents/hiringAgent.js";
import { scoreCompany }    from "../scoring/engine.js";
import { saveReport, updateReportStatus } from "../db/report.js";
import { cacheReport } from "../cache/redis.js";
import { disambiguateCompany } from "./disambiguate.js";

// --------------------------------------------------------------
// TYPES
// --------------------------------------------------------------

export interface OrchestratorOptions {
  /** Called every time an SSE event is emitted */
  onEvent: (event: SSEEvent) => void;
  /** Pre-selected candidate ID (after disambiguation UI) */
  selectedCandidateId?: string;
}

export interface OrchestratorResult {
  reportId:             string;
  needsDisambiguation:  boolean;
  candidates:           DisambiguationCandidate[];
}

// --------------------------------------------------------------
// AGENT PROGRESS WEIGHTS (must sum to 100)
// Used to compute overall % progress for the SSE stream
// --------------------------------------------------------------

const AGENT_PROGRESS: Record<keyof AgentResults, number> = {
  gov:    20,
  web:    20,
  social: 20,
  hiring: 15,
  layoff: 15,
} as const;

const SCORING_PROGRESS = 10; // Remaining 10% for scoring step

// --------------------------------------------------------------
// MAIN ORCHESTRATOR
// --------------------------------------------------------------

export async function orchestrate(
  request:  SearchRequest,
  reportId: string,
  options:  OrchestratorOptions
): Promise<OrchestratorResult> {
  const { onEvent, selectedCandidateId } = options;
  let progress = 0;

  const emit = (event: SSEEvent) => {
    onEvent(event);
  };

  // ── Step 1: Disambiguate ──────────────────────────────────────

  emit({
    type:     "agent:started",
    agent:    undefined,
    message:  `Searching for "${request.companyName}"…`,
    progress: 0,
  });

  const { company, candidates, needsDisambiguation } =
    await disambiguateCompany(request, selectedCandidateId);

  if (needsDisambiguation) {
    // Return early — frontend will show disambiguation UI
    // User picks a candidate, then re-calls with selectedCandidateId
    return { reportId, needsDisambiguation: true, candidates };
  }

  emit({
    type:    "agent:done",
    message: `Found: ${company.name} (${company.region})`,
    progress: 5,
  });

  // Update DB status to IN_PROGRESS
  await updateReportStatus(reportId, ReportStatus.IN_PROGRESS, { company });

  // ── Step 2: Run all agents in parallel ───────────────────────

  progress = 5;
  const agentResults: AgentResults = {
    gov:    null,
    web:    null,
    social: null,
    hiring: null,
    layoff: null,
  };

  // Announce all agents are starting
  for (const agent of Object.keys(agentResults) as Array<keyof AgentResults>) {
    emit({
      type:    "agent:started",
      agent,
      message: agentStartMessage(agent),
      progress,
    });
  }

  // Run all 5 agents concurrently — failures are isolated
  const agentPromises: Array<Promise<void>> = [

    // Government / Legitimacy
    runGovAgent(company, request.registrationNumber)
      .then((result) => {
        agentResults.gov = result;
        progress += AGENT_PROGRESS.gov;
        emit({
          type:    result.status === AgentStatus.DONE ? "agent:done" : "agent:failed",
          agent:   "gov",
          message: result.status === AgentStatus.DONE
            ? `Legitimacy: ${result.legitimacyStatus} — Registration: ${result.registrationFound ? "✅ Found" : "❌ Not found"}`
            : `Gov check failed: ${result.error}`,
          progress,
        });
      })
      .catch((err) => {
        agentResults.gov = null;
        progress += AGENT_PROGRESS.gov;
        emit({ type: "agent:failed", agent: "gov", message: `Gov agent error: ${err.message}`, progress });
      }),

    // Web (Google News + Glassdoor + Trustpilot)
    runWebAgent(company)
      .then((result) => {
        agentResults.web = result;
        progress += AGENT_PROGRESS.web;
        emit({
          type:    result.status === AgentStatus.DONE ? "agent:done" : "agent:failed",
          agent:   "web",
          message: result.status === AgentStatus.DONE
            ? `Glassdoor: ${result.glassdoorRating ?? "N/A"}/5 — ${result.googleNewsHeadlines.length} headlines`
            : `Web agent failed: ${result.error}`,
          progress,
        });
      })
      .catch((err) => {
        agentResults.web = null;
        progress += AGENT_PROGRESS.web;
        emit({ type: "agent:failed", agent: "web", message: `Web agent error: ${err.message}`, progress });
      }),

    // Social (Reddit + Quora + LinkedIn)
    runSocialAgent(company)
      .then((result) => {
        agentResults.social = result;
        progress += AGENT_PROGRESS.social;
        emit({
          type:    result.status === AgentStatus.DONE ? "agent:done" : "agent:failed",
          agent:   "social",
          message: result.status === AgentStatus.DONE
            ? `Reddit: ${result.redditPostCount} posts — Sentiment: ${formatSentiment(result.redditSentimentScore)}`
            : `Social agent failed: ${result.error}`,
          progress,
        });
      })
      .catch((err) => {
        agentResults.social = null;
        progress += AGENT_PROGRESS.social;
        emit({ type: "agent:failed", agent: "social", message: `Social agent error: ${err.message}`, progress });
      }),

    // Hiring (LinkedIn Jobs + Indeed + Naukri + Careers page)
    runHiringAgent(company)
      .then((result) => {
        agentResults.hiring = result;
        progress += AGENT_PROGRESS.hiring;
        emit({
          type:    result.status === AgentStatus.DONE ? "agent:done" : "agent:failed",
          agent:   "hiring",
          message: result.status === AgentStatus.DONE
            ? `${result.totalOpenRoles ?? 0} open roles — Trend: ${result.hiringTrend} — Ghost jobs: ${result.ghostJobsDetected}`
            : `Hiring agent failed: ${result.error}`,
          progress,
        });
      })
      .catch((err) => {
        agentResults.hiring = null;
        progress += AGENT_PROGRESS.hiring;
        emit({ type: "agent:failed", agent: "hiring", message: `Hiring agent error: ${err.message}`, progress });
      }),

    // Layoff (Layoffs.fyi + News + Crunchbase + LinkedIn)
    runLayoffAgent(company, agentResults.web?.glassdoorReviewCount)
      .then((result) => {
        agentResults.layoff = result;
        progress += AGENT_PROGRESS.layoff;
        emit({
          type:    result.status === AgentStatus.DONE ? "agent:done" : "agent:failed",
          agent:   "layoff",
          message: result.status === AgentStatus.DONE
            ? result.recentLayoffDetected
              ? `🚨 Layoff detected: ${result.recentLayoffDate} — ${result.recentLayoffPercent ?? "?"}% workforce`
              : `No recent layoffs detected — Funding: ${result.fundingStatus ?? "Unknown"}`
            : `Layoff agent failed: ${result.error}`,
          progress,
        });
      })
      .catch((err) => {
        agentResults.layoff = null;
        progress += AGENT_PROGRESS.layoff;
        emit({ type: "agent:failed", agent: "layoff", message: `Layoff agent error: ${err.message}`, progress });
      }),
  ];

  // Wait for all agents — individual failures don't abort the run
  await Promise.allSettled(agentPromises);

  // ── Step 3: Scoring ──────────────────────────────────────────

  emit({
    type:    "scoring:started",
    message: "Running AI scoring engine…",
    progress,
  });

  let scoringOutput;
  try {
    scoringOutput = await scoreCompany({
      company,
      agentResults,
      scoredAt: new Date().toISOString(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    emit({ type: "error", message: `Scoring failed: ${message}`, progress: 100 });
    await updateReportStatus(reportId, ReportStatus.FAILED);
    throw err;
  }

  progress = Math.min(progress + SCORING_PROGRESS, 95);
  emit({
    type:    "scoring:done",
    message: `Score: ${scoringOutput.finalScore}/10 — ${scoringOutput.redFlags.length} red flags`,
    progress,
  });

  // ── Step 4: Assemble final report ────────────────────────────

  const sources     = buildSourceSummaries(agentResults);
  const rawSamples  = mergeRawSamples(agentResults);
  const totalPoints = sources.reduce((sum, s) => sum + s.dataPoints, 0);
  const now         = new Date();
  const expiresAt   = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  const report: CompanyReport = {
    id:               reportId,
    status:           ReportStatus.COMPLETE,
    company,
    finalScore:       scoringOutput.finalScore,
    jobSeekerSafetyScore: scoringOutput.jobSeekerSafetyScore ?? null,
    signalGreenFlags: scoringOutput.signalGreenFlags ?? [],
    signalRedFlags:   scoringOutput.signalRedFlags ?? [],
    salaryDelayDetected: scoringOutput.salaryDelayDetected ?? false,
    offerRescindDetected: scoringOutput.offerRescindDetected ?? false,
    applyVerdict: scoringOutput.applyVerdict ?? undefined,
    applyReasons: scoringOutput.applyReasons ?? [],
    applyWarnings: scoringOutput.applyWarnings ?? [],
    openRoles: scoringOutput.openRoles ?? null,
    scoreBreakdown:   scoringOutput.scoreBreakdown,
    legitimacyStatus: scoringOutput.legitimacyStatus,
    redFlags:         scoringOutput.redFlags,
    greenFlags:       scoringOutput.greenFlags,
    aiVerdict:        scoringOutput.aiVerdict,
    sources,
    totalDataPoints:  totalPoints,
    rawSamples,
    agentResults,
    createdAt:        now.toISOString(),
    expiresAt:        expiresAt.toISOString(),
    companyRebuttal:  null,
  };

  // ── Step 5: Persist ──────────────────────────────────────────

  await Promise.allSettled([
    saveReport(report),
    cacheReport(report),
  ]);

  // ── Step 6: Emit report ready ────────────────────────────────

  emit({
    type:    "report:ready",
    message: "Report complete!",
    progress: 100,
    report,
  });

  return { reportId, needsDisambiguation: false, candidates: [] };
}

// --------------------------------------------------------------
// SOURCE SUMMARIES — one entry per data source used
// --------------------------------------------------------------

function buildSourceSummaries(agentResults: AgentResults): SourceSummary[] {
  const now = new Date().toISOString();
  const summaries: SourceSummary[] = [];

  const addSource = (
    source:     DataSource,
    dataPoints: number,
    sourceUrl:  string | null = null
  ) => {
    if (dataPoints > 0) {
      summaries.push({ source, dataPoints, fetchedAt: now, cached: false, sourceUrl });
    }
  };

  const { gov, web, social, hiring, layoff } = agentResults;

  if (gov) {
    addSource(gov.registrySource, gov.rawSamples.length + (gov.directors.length > 0 ? 1 : 0));
  }
  if (web) {
    addSource(DataSource.GLASSDOOR,    web.glassdoorRating    ? web.glassdoorReviewCount ?? 1 : 0);
    addSource(DataSource.GOOGLE_NEWS,  web.googleNewsHeadlines.length);
    addSource(DataSource.TRUSTPILOT,   web.trustpilotRating   ? 1 : 0);
  }
  if (social) {
    addSource(DataSource.REDDIT,  social.redditPostCount);
    addSource(DataSource.QUORA,   social.rawSamples.filter((s) => s.source === DataSource.QUORA).length);
    addSource(DataSource.LINKEDIN, social.rawSamples.filter((s) => s.source === DataSource.LINKEDIN).length);
  }
  if (hiring) {
    addSource(DataSource.LINKEDIN, hiring.rawSamples.filter((s) => s.source === DataSource.LINKEDIN).length);
    addSource(DataSource.INDEED,   hiring.rawSamples.filter((s) => s.source === DataSource.INDEED).length);
    addSource(DataSource.NAUKRI,   hiring.rawSamples.filter((s) => s.source === DataSource.NAUKRI).length);
  }
  if (layoff) {
    addSource(DataSource.LAYOFFS_FYI, layoff.rawSamples.filter((s) => s.source === DataSource.LAYOFFS_FYI).length);
    addSource(DataSource.CRUNCHBASE,  layoff.rawSamples.filter((s) => s.source === DataSource.CRUNCHBASE).length);
  }

  // Deduplicate by source — sum data points for sources that appear in multiple agents
  const merged = new Map<DataSource, SourceSummary>();
  for (const s of summaries) {
    if (merged.has(s.source)) {
      merged.get(s.source)!.dataPoints += s.dataPoints;
    } else {
      merged.set(s.source, { ...s });
    }
  }

  return [...merged.values()];
}

// --------------------------------------------------------------
// MERGE RAW SAMPLES — deduplicated, capped at 30 total
// --------------------------------------------------------------

function mergeRawSamples(agentResults: AgentResults): RawDataSample[] {
  const all: RawDataSample[] = [
    ...(agentResults.gov?.rawSamples    ?? []),
    ...(agentResults.web?.rawSamples    ?? []),
    ...(agentResults.social?.rawSamples ?? []),
    ...(agentResults.hiring?.rawSamples ?? []),
    ...(agentResults.layoff?.rawSamples ?? []),
  ];

  // Deduplicate by excerpt
  const seen = new Set<string>();
  return all
    .filter((s) => {
      const key = s.excerpt.slice(0, 80);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 30);
}

// --------------------------------------------------------------
// HELPERS
// --------------------------------------------------------------

function agentStartMessage(agent: keyof AgentResults): string {
  const messages: Record<keyof AgentResults, string> = {
    gov:    "Checking government registries…",
    web:    "Fetching Glassdoor + Google News…",
    social: "Scanning Reddit + Quora…",
    hiring: "Analysing job postings…",
    layoff: "Checking Layoffs.fyi + Crunchbase…",
  };
  return messages[agent];
}

function formatSentiment(score: number | null): string {
  if (score === null) return "N/A";
  if (score > 0.2)    return `😊 Positive (${score.toFixed(2)})`;
  if (score < -0.2)   return `😤 Negative (${score.toFixed(2)})`;
  return `😐 Neutral (${score.toFixed(2)})`;
}
