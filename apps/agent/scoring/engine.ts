// ==============================================================
// CompanyScore — Scoring Engine
// Uses Gemini as the default free-tier LLM path and Groq only when configured.
//
// Responsibilities:
//  1. Apply hard rules (caps + deductions) from rubric
//  2. Build a structured prompt from aggregated agent results
//  3. Call LLM to compute sub-scores, flags, and AI verdict
//  4. Validate + normalise LLM output
//  5. Return a typed ScoringOutput
// ==============================================================

import OpenAI from "openai"; // Groq is OpenAI-compatible
import { GoogleGenerativeAI } from "@google/generative-ai";

import {
  FlagSeverity,
  LegitimacyStatus,
  DataSource,
  type ApplyVerdict,
  type ScoringInput,
  type ScoringOutput,
  type SubScore,
  type ScoreBreakdown,
  type Flag,
} from "@companyscore/shared-types";

import {
  DIMENSION_WEIGHTS,
  HARD_RULES,
  type HardRule,
  GREEN_FLAGS,
  type GreenFlagRule,
  SCORING_SYSTEM_PROMPT,
  LEGITIMACY_SCORE_MAP,
  SOURCE_TRUST,
  clampScore,
  roundScore,
  getDimensionWeights,
  glassdoorToSubScore,
  redditSentimentToSubScore,
  SENTIMENT,
  HIRING,
  LAYOFF,
} from "./rubric.js";

const RISK_ASYMMETRY_MULTIPLIER = 1.2;
const EMPLOYEE_SENTIMENT_ANCHOR_TOLERANCE = 1.5;
const HARD_RULE_DEDUCTION_CAP = 3.0;
const GREEN_BONUS_CAP = 2.5;
const FINAL_SCORE_FLOOR = 1.0;
const DEBUG_SCORING = process.env.DEBUG_SCORING === "1";

// --------------------------------------------------------------
// LLM CLIENTS
// --------------------------------------------------------------

const GROQ_MODEL   = process.env.GROQ_MODEL   ?? "llama-3.3-70b-versatile";
const GEMINI_MODEL = process.env.GEMINI_MODEL ?? "gemini-2.0-flash";

// --------------------------------------------------------------
// TYPES — LLM JSON response shape
// --------------------------------------------------------------

interface LLMSubScore {
  rawScore:    number;
  rationale:   string;
}

interface LLMFlag {
  label:      string;
  detail:     string;
  severity:   "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  source:     string;
  sourceUrl:  string | null;
  eventDate:  string | null;
  referenceQuote: string | null;
}

interface LLMScoringResponse {
  subScores: {
    legitimacy:           LLMSubScore;
    employeeSentiment:    LLMSubScore;
    hiringHealth:         LLMSubScore;
    layoffRisk:           LLMSubScore;
    cultureAndManagement: LLMSubScore;
    growthTrajectory:     LLMSubScore;
  };
  redFlags:   LLMFlag[];
  greenFlags: LLMFlag[];
  aiVerdict:  string;
  applyVerdict?: ApplyVerdict;
  applyReasons?: string[];
  applyWarnings?: string[];
}

// --------------------------------------------------------------
// MAIN EXPORT
// --------------------------------------------------------------

export async function scoreCompany(input: ScoringInput): Promise<ScoringOutput> {
  const { company, agentResults, scoredAt } = input;

  // 1. Build formula anchors + confidence from agent results
  const employeeSentimentFloor = computeEmployeeSentimentFloor(agentResults);
  const confidence = computeDimensionConfidence(agentResults);

  // 2. Build structured context from agent results (include anchors)
  const context = buildScoringContext(input, { employeeSentimentFloor, confidence });

  // 3. Call LLM (Groq → Gemini fallback)
  const llmResponse = await callLLMWithFallback(context);

  // 4. Apply confidence shift to reduce low-evidence hallucinations
  const afterConfidence = applyConfidenceShiftToLLM(llmResponse, confidence);

  // 5. Evaluate rule-based signals (hard rules + green flags) for calibration + scoring
  const { appliedRules: rawAppliedRules, hardRuleSignals } = evaluateHardRules(agentResults);
  const appliedRules = dedupeRules(rawAppliedRules);

  const signalGreenFlags = evaluateGreenFlags(agentResults, hardRuleSignals);
  const signalRedFlags = appliedRules
    .filter((r) => r.type === "deduction")
    .map((r) => ({ id: r.id, label: r.description, deduction: r.value * RISK_ASYMMETRY_MULTIPLIER }));

  // 6. Calibration guard (prevents pessimistic LLM defaults)
  const adjusted = applyCalibrationGuardToLLM(afterConfidence, {
    agentResults,
    appliedRules,
    signalGreenFlags,
  });

  // 7. Build ScoreBreakdown from adjusted sub-scores + weights
  const scoreBreakdown = buildScoreBreakdown(adjusted, company.founded ?? null, appliedRules);

  // 8. Compute baseline composite score (neutral baseline is 5.0)
  const rawFinal = Object.values(scoreBreakdown).reduce(
    (sum, dim) => sum + dim.weightedScore,
    0
  );

  const weightedBaseScore = roundScore(clampScore(rawFinal));

  // Weighted math sanity check (dev only)
  if (DEBUG_SCORING) {
    console.assert(
      weightedBaseScore >= 4.0 && weightedBaseScore <= 8.0,
      `[score] Weighted base score ${weightedBaseScore} is suspicious — check sub-scores`
    );
  }

  // 9. Start from neutral baseline + evidence deviation (equivalent to weightedBaseScore here)
  let finalScore = weightedBaseScore;

  // 10. Apply hard rule caps (caps are applied before deductions)
  for (const rule of appliedRules) {
    if (rule.type === "cap") finalScore = Math.min(finalScore, rule.value);
  }

  // 11. Apply deduction cap (total hard-rule deductions cannot exceed HARD_RULE_DEDUCTION_CAP)
  const rawDeductions = appliedRules
    .filter((r) => r.type === "deduction")
    .reduce((sum, r) => sum + r.value * RISK_ASYMMETRY_MULTIPLIER, 0);
  const totalDeductions = Math.min(rawDeductions, HARD_RULE_DEDUCTION_CAP);
  finalScore -= totalDeductions;

  // 12. Apply green bonuses (capped)
  const rawGreenBonus = signalGreenFlags.reduce((sum, g) => sum + g.bonus, 0);
  const greenFlagBonuses = Math.min(rawGreenBonus, GREEN_BONUS_CAP);
  finalScore += greenFlagBonuses;

  finalScore = roundScore(clampScore(finalScore));
  finalScore = Math.max(FINAL_SCORE_FLOOR, finalScore);

  if (DEBUG_SCORING) {
    console.log("[score] breakdown", {
      company: company.name,
      weightedBaseScore,
      appliedHardRules: appliedRules.map((r) => ({
        id: r.id,
        type: r.type,
        value: r.value,
        appliedValue:
          r.type === "deduction" ? r.value * RISK_ASYMMETRY_MULTIPLIER : r.value,
      })),
      rawDeductions,
      totalDeductions,
      signalGreenFlags,
      rawGreenBonus,
      greenFlagBonuses,
      finalScore,
      subs: Object.fromEntries(
        Object.entries(scoreBreakdown).map(([k, v]) => [k, v.rawScore])
      ),
    });
  }

  // 12. Merge LLM flags with hard-rule flags
  const hardRuleFlags: Flag[] = appliedRules.map((rule, i) => ({
    id: `hard-rule-${i}`,
    label: rule.id.replace(/_/g, " "),
    detail: rule.description,
    severity: rule.severity,
    source: DataSource.MCA, // hard rules come from gov or platform data
    sourceUrl: null,
    eventDate: null,
    referenceQuote: null,
    triggeredHardRule: true,
  }));

  const redFlags: Flag[] = [
    ...hardRuleFlags,
    ...adjusted.redFlags.map((f, i) => mapLLMFlag(f, i, true)),
  ];

  const greenFlags: Flag[] = dedupeFlags([
    ...signalGreenFlags.map((f, i) => mapSignalGreenFlag(f, i)),
    ...adjusted.greenFlags.map((f, i) => mapLLMFlag(f, i, false)),
  ]);

  // 7. Determine legitimacy status
  const legitimacyStatus = deriveLegitimacyStatus(agentResults);

  const jobSeekerSafetyScore = computeJobSeekerSafetyScore({
    scoreBreakdown,
    hardRuleSignals,
  });

  const salaryDelayDetected = hardRuleSignals.salaryDelaySignals;
  const offerRescindDetected = hardRuleSignals.offerRescindPattern;

  const applyVerdict = computeApplyVerdict(finalScore, signalGreenFlags, signalRedFlags, {
    salaryDelayDetected,
    offerRescindDetected,
  });

  const applyReasons =
    (adjusted.applyReasons?.filter(Boolean) ?? []).slice(0, 4);
  const applyWarnings =
    (adjusted.applyWarnings?.filter(Boolean) ?? []).slice(0, 3);

  const finalApplyReasons =
    applyReasons.length >= 2 ? applyReasons : deriveApplyReasonsFallback(finalScore, signalGreenFlags, signalRedFlags);
  const finalApplyWarnings =
    applyWarnings.length >= 1 ? applyWarnings : deriveApplyWarningsFallback(applyVerdict);

  const openRoles = buildOpenRoles(agentResults, input.company);

  return {
    finalScore,
    signalGreenFlags,
    signalRedFlags,
    scoreBreakdown,
    redFlags,
    greenFlags,
    aiVerdict: adjusted.aiVerdict,
    legitimacyStatus,
    jobSeekerSafetyScore,
    salaryDelayDetected,
    offerRescindDetected,
    applyVerdict,
    applyReasons: finalApplyReasons,
    applyWarnings: finalApplyWarnings,
    openRoles,
  };
}

function computeApplyVerdict(
  finalScore: number,
  greenFlags: Array<{ id: string; label: string; bonus: number; emoji?: string }>,
  redFlags: Array<{ id: string; label: string; deduction: number }>,
  report: { salaryDelayDetected: boolean; offerRescindDetected: boolean }
): ApplyVerdict {
  const hardNoTriggers = [
    report.salaryDelayDetected === true,
    report.offerRescindDetected === true,
    finalScore < 2.5,
    redFlags.some((r) => r.id === "SALARY_DELAY_SIGNALS"),
    redFlags.some((r) => r.id === "OFFER_RESCIND_PATTERN"),
    redFlags.some((r) => r.id === "FRAUD_OR_LEGAL_ACTION"),
  ];
  if (hardNoTriggers.some(Boolean)) return "HARD_NO";

  if (finalScore >= 7.5) return "STRONG_YES";
  if (finalScore >= 6.0) return "YES";
  if (finalScore >= 4.5) return "CAUTION";
  if (finalScore >= 3.0) return "NO";
  return "HARD_NO";
}

function deriveApplyReasonsFallback(
  finalScore: number,
  green: Array<{ id: string; label: string; bonus: number; emoji?: string }>,
  red: Array<{ id: string; label: string; deduction: number }>
): string[] {
  const reasons: string[] = [];
  if (finalScore >= 6.0) {
    reasons.push("Overall score is above average");
    if (green.length) reasons.push(`Positive signals: ${green.slice(0, 2).map((g) => g.label).join(", ")}`);
  } else if (finalScore >= 4.5) {
    reasons.push("Mixed signals across sources");
    if (red.length) reasons.push(`Key risks: ${red.slice(0, 2).map((r) => r.label).join(", ")}`);
  } else {
    reasons.push("Risk signals outweigh positives");
    if (red.length) reasons.push(`Main concern: ${red[0]!.label}`);
  }
  return reasons.map((r) => r.slice(0, 70)).slice(0, 4);
}

function deriveApplyWarningsFallback(verdict: ApplyVerdict): string[] {
  if (verdict === "HARD_NO") {
    return ["Do not resign without verifying pay stability"];
  }
  if (verdict === "NO") {
    return ["Confirm offer terms in writing before proceeding"];
  }
  return [
    "Confirm role scope and team size in interviews",
    "Verify offer letter terms before resigning",
  ].slice(0, 3);
}

function buildOpenRoles(
  agentResults: ScoringInput["agentResults"],
  company: ScoringInput["company"]
): ScoringOutput["openRoles"] {
  const h = agentResults.hiring;
  if (!h || h.totalOpenRoles == null) return null;

  const technical = h.technicalRoles ?? { count: 0, topTitles: [], departments: [] };
  const nonTechnical = h.nonTechnicalRoles ?? { count: Math.max(0, h.totalOpenRoles), topTitles: [], departments: [] };
  const design = h.designRoles ?? { count: 0, topTitles: [] };

  const jobsPageUrl =
    h.jobsPageUrl ??
    (company.region === "IN"
      ? `https://www.naukri.com/${encodeURIComponent(company.name)}-jobs`
      : `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(company.name)}`);

  return {
    total: h.totalOpenRoles ?? 0,
    technical,
    nonTechnical,
    design,
    source: h.hiringSource ?? "Unknown",
    lastUpdated: h.rolesLastUpdated ?? new Date().toISOString(),
    jobsPageUrl,
  };
}

// --------------------------------------------------------------
// BUILD SCORING CONTEXT — structured data sent to LLM
// --------------------------------------------------------------

function buildScoringContext(
  input: ScoringInput,
  anchors: {
    employeeSentimentFloor: number;
    confidence: Record<keyof ScoreBreakdown, number>;
  }
): string {
  const { company, agentResults, scoredAt } = input;
  const { web, social, gov, hiring, layoff } = agentResults;

  const recencyNote = (date: string | null) =>
    date ? `(${Math.round((Date.now() - new Date(date).getTime()) / 86400000)}d ago)` : "";

  return `
## COMPANY BEING SCORED
Name: ${company.name}
Industry: ${company.industry ?? "Unknown"}
Region: ${company.region}
Founded: ${company.founded ?? "Unknown"}
Size: ${company.size ?? "Unknown"}
Headquarters: ${company.headquarters ?? "Unknown"}
Website: ${company.website ?? "Unknown"}
Scored at: ${scoredAt}

---

## FORMULA ANCHORS (do not ignore)
Computed employee sentiment floor (formula-based): ${anchors.employeeSentimentFloor.toFixed(1)}/10
Employee sentiment constraint: Your employeeSentiment rawScore MUST be within ±${EMPLOYEE_SENTIMENT_ANCHOR_TOLERANCE.toFixed(1)} of the floor unless you cite strong contradicting evidence.

Data confidence (0.0–1.0; low confidence means guessing risk):
- legitimacy: ${anchors.confidence.legitimacy.toFixed(2)}
- employeeSentiment: ${anchors.confidence.employeeSentiment.toFixed(2)}
- hiringHealth: ${anchors.confidence.hiringHealth.toFixed(2)}
- layoffRisk: ${anchors.confidence.layoffRisk.toFixed(2)}
- cultureAndManagement: ${anchors.confidence.cultureAndManagement.toFixed(2)}
- growthTrajectory: ${anchors.confidence.growthTrajectory.toFixed(2)}

---

## GOVERNMENT / LEGITIMACY DATA
Registration found: ${gov?.registrationFound ?? "No data"}
Registration number: ${gov?.registrationNumber ?? "N/A"}
Legitimacy status: ${gov?.legitimacyStatus ?? "UNKNOWN"}
Filings current: ${gov?.filingsCurrentYear ?? "Unknown"}
EPFO compliant (India): ${gov?.epfoCompliant ?? "Unknown"}
GST registered (India): ${gov?.gstRegistered ?? "Unknown"}
Domain age (years): ${gov?.domainAgeYears ?? "Unknown"}
Address verified: ${gov?.addressVerified ?? "Unknown"}
Director risk flag: ${gov?.directorRiskFlag ? "YES — directors linked to flagged companies" : "No"}
Directors: ${gov?.directors?.map((d) => d.name).join(", ") || "Unknown"}

---

## EMPLOYEE SENTIMENT DATA
Glassdoor rating: ${web?.glassdoorRating ?? "No data"} / 5
Glassdoor review count: ${web?.glassdoorReviewCount ?? "Unknown"}
Glassdoor CEO approval: ${web?.glassdoorCeoApproval ?? "Unknown"}%
Glassdoor interview rating: ${web?.glassdoorInterviewRating ?? "Unknown"}
Trustpilot rating: ${web?.trustpilotRating ?? "No data"} / 5
Reddit post count: ${social?.redditPostCount ?? 0}
Reddit sentiment score: ${social?.redditSentimentScore ?? "No data"} (-1 = very negative, +1 = very positive)
Reddit top signals: ${social?.redditTopSignals?.join(", ") || "None"}
Quora sentiment: ${social?.quoraSentimentScore ?? "No data"}
LinkedIn post sentiment: ${social?.linkedinRecentPostSentiment ?? "No data"}

---

## HIRING HEALTH DATA
Total open roles: ${hiring?.totalOpenRoles ?? "Unknown"}
Hiring trend: ${hiring?.hiringTrend ?? "Unknown"}
Technical role ratio: ${hiring?.techRoleRatio != null ? `${Math.round(hiring.techRoleRatio * 100)}%` : "Unknown"}
Ghost jobs detected: ${hiring?.ghostJobsDetected ?? 0} (JDs live > 90 days)
Role-business mismatch: ${hiring?.roleMismatchDetected ? "YES — roles don't match stated business" : "No"}
Oldest job posting: ${hiring?.oldestJobPostingDays ?? "Unknown"} days

---

## LAYOFF RISK DATA
Recent layoff detected: ${layoff?.recentLayoffDetected ? "YES" : "No"}
Layoff date: ${layoff?.recentLayoffDate ? `${layoff.recentLayoffDate} ${recencyNote(layoff.recentLayoffDate)}` : "N/A"}
Layoff headcount: ${layoff?.recentLayoffHeadcount ?? "N/A"} (${layoff?.recentLayoffPercent ?? "?"}% of workforce)
LinkedIn headcount delta (90d): ${layoff?.linkedinHeadcountDelta90d != null ? `${layoff.linkedinHeadcountDelta90d > 0 ? "+" : ""}${layoff.linkedinHeadcountDelta90d}%` : "Unknown"}
Glassdoor review spike: ${layoff?.glassdoorReviewSpike ? "YES — sudden surge in reviews (departure signal)" : "No"}
Funding status: ${layoff?.fundingStatus ?? "Unknown"}
Last funding: ${layoff?.lastFundingDate ?? "Unknown"} — $${layoff?.lastFundingAmountUsd ? (layoff.lastFundingAmountUsd / 1_000_000).toFixed(1) + "M" : "Unknown"}

---

## RECENT NEWS HEADLINES
${
  web?.googleNewsHeadlines?.slice(0, 5).map((h) => `• ${h.title} (${h.date})`).join("\n") ||
  "No recent news found"
}

---

## RAW SIGNAL SAMPLES (employee voices — anonymised)
${
  [
    ...(web?.rawSamples ?? []),
    ...(social?.rawSamples ?? []),
  ]
    .slice(0, 8)
    .map((s) => `[${s.source}] "${s.excerpt}" (${s.sentiment ?? "neutral"})`)
    .join("\n") || "No raw samples available"
}
`.trim();
}

function computeEmployeeSentimentFloor(agentResults: ScoringInput["agentResults"]): number {
  const { web, social } = agentResults;
  const contributions: Array<{ score: number; weight: number }> = [];

  if (web?.glassdoorRating != null) {
    contributions.push({
      score: glassdoorToSubScore(web.glassdoorRating),
      weight: SOURCE_TRUST[DataSource.GLASSDOOR],
    });
  }
  if (web?.trustpilotRating != null) {
    contributions.push({
      score: glassdoorToSubScore(web.trustpilotRating),
      weight: SOURCE_TRUST[DataSource.TRUSTPILOT],
    });
  }
  if (social?.redditSentimentScore != null) {
    contributions.push({
      score: redditSentimentToSubScore(social.redditSentimentScore),
      weight: SOURCE_TRUST[DataSource.REDDIT],
    });
  }
  if (social?.quoraSentimentScore != null) {
    contributions.push({
      score: clampScore(social.quoraSentimentScore * 10),
      weight: SOURCE_TRUST[DataSource.QUORA],
    });
  }

  if (!contributions.length) return 5.0;
  const totalWeight = contributions.reduce((s, c) => s + c.weight, 0);
  const weightedSum = contributions.reduce((s, c) => s + c.score * c.weight, 0);
  return roundScore(clampScore(weightedSum / Math.max(0.0001, totalWeight)));
}

function computeDimensionConfidence(
  agentResults: ScoringInput["agentResults"]
): Record<keyof ScoreBreakdown, number> {
  const { gov, web, social, hiring, layoff } = agentResults;
  const hasAnyRawSamples =
    (web?.rawSamples?.length ?? 0) +
      (social?.rawSamples?.length ?? 0) +
      (gov?.rawSamples?.length ?? 0) >
    0;

  const legitimacy = gov?.registrationFound ? 1.0 : (gov ? 0.3 : 0.2);

  const employeeSentimentReviews = web?.glassdoorReviewCount ?? 0;
  const employeeSentiment = clamp01(
    Math.min(1.0, employeeSentimentReviews / 50) * (web?.glassdoorRating != null ? 1.0 : 0.7)
  );

  const hiringHealth = hiring?.totalOpenRoles != null ? 0.9 : (hiring ? 0.4 : 0.3);
  const layoffRisk = layoff?.recentLayoffDetected != null ? 1.0 : (layoff ? 0.6 : 0.5);

  // These two are typically LLM-inferred from text/news; treat as moderate unless we have raw samples/headlines.
  const cultureAndManagement = hasAnyRawSamples ? 0.6 : 0.4;
  const growthTrajectory = (web?.googleNewsHeadlines?.length ?? 0) > 0 ? 0.6 : 0.4;

  return {
    legitimacy: clamp01(legitimacy),
    employeeSentiment: clamp01(employeeSentiment),
    hiringHealth: clamp01(hiringHealth),
    layoffRisk: clamp01(layoffRisk),
    cultureAndManagement: clamp01(cultureAndManagement),
    growthTrajectory: clamp01(growthTrajectory),
  };
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function applyConfidenceShift(rawScore: number, confidence: number): number {
  // Low confidence pulls score toward neutral (5.0)
  return rawScore * confidence + 5.0 * (1 - confidence);
}

function applyConfidenceShiftToLLM(
  llmResponse: LLMScoringResponse,
  confidence: Record<keyof ScoreBreakdown, number>
): LLMScoringResponse {
  const copy: LLMScoringResponse = JSON.parse(JSON.stringify(llmResponse));
  (Object.keys(copy.subScores) as Array<keyof LLMScoringResponse["subScores"]>).forEach((k) => {
    copy.subScores[k].rawScore = clampScore(applyConfidenceShift(copy.subScores[k].rawScore, confidence[k]));
  });
  return copy;
}

function evaluateGreenFlags(
  agentResults: ScoringInput["agentResults"],
  hardRuleSignals: { salaryDelaySignals: boolean; offerRescindPattern: boolean }
): Array<{ id: string; label: string; bonus: number; emoji?: string }> {
  const triggered: Array<{ id: string; label: string; bonus: number; emoji?: string }> = [];

  for (const flag of GREEN_FLAGS) {
    if (checkGreenFlag(flag, agentResults, hardRuleSignals)) {
      triggered.push({ id: flag.id, label: flag.label, bonus: flag.bonus, emoji: flag.emoji });
    }
  }

  // De-dupe by id (and avoid stacking overlapping Glassdoor flags twice if both fire)
  const byId = new Map<string, { id: string; label: string; bonus: number; emoji?: string }>();
  for (const f of triggered) {
    const prev = byId.get(f.id);
    if (!prev || f.bonus > prev.bonus) byId.set(f.id, f);
  }

  // If exceptional fires, drop the lower-tier one to prevent double-counting the same signal.
  if (byId.has("EXCEPTIONAL_GLASSDOOR_RATING")) byId.delete("HIGH_GLASSDOOR_RATING");

  return [...byId.values()];
}

function checkGreenFlag(
  flag: GreenFlagRule,
  data: ScoringInput["agentResults"],
  hardRuleSignals: { salaryDelaySignals: boolean; offerRescindPattern: boolean }
): boolean {
  const { web, social, hiring, layoff } = data;

  switch (flag.id) {
    case "HIGH_GLASSDOOR_RATING":
      return (web?.glassdoorRating ?? 0) >= 4.0 && (web?.glassdoorReviewCount ?? 0) >= 20;

    case "EXCEPTIONAL_GLASSDOOR_RATING":
      return (web?.glassdoorRating ?? 0) >= 4.3 && (web?.glassdoorReviewCount ?? 0) >= 50;

    case "ACTIVE_HIRING_SURGE":
      // True hiring growth % is not collected yet; use conservative proxy.
      return (hiring?.hiringTrend ?? "unknown") === "growing" && (hiring?.totalOpenRoles ?? 0) >= 10;

    case "RECENT_FUNDING":
      if (!layoff?.lastFundingDate) return false;
      return (Date.now() - new Date(layoff.lastFundingDate).getTime()) / 86400000 <= 365;

    case "NO_LAYOFF_SIGNALS":
      // Only if layoff agent explicitly says "no" (not missing data)
      return layoff?.recentLayoffDetected === false;

    case "SALARY_PAID_ON_TIME": {
      // Salary paid on time = no salary-delay pattern in last 90 days.
      // Only mark as positive if we have enough samples to be meaningful OR we explicitly detected no issues.
      if (hardRuleSignals.salaryDelaySignals) return false;
      const hasAnySamples = (data.social?.rawSamples?.length ?? 0) + (data.web?.rawSamples?.length ?? 0) >= 3;
      const anySalaryDelay90d = detectPatternInSamples(
        data,
        [
          "salary delayed",
          "salary delay",
          "delayed salary",
          "not paid",
          "unpaid salary",
          "late salary",
          "salary not credited",
          "payment delayed",
        ],
        1,
        90
      );
      return hasAnySamples && !anySalaryDelay90d;
    }

    case "STRONG_LINKEDIN_TENURE":
      // Not collected yet.
      return false;

    case "POSITIVE_REDDIT_SENTIMENT":
      return (social?.redditSentimentScore ?? 0) > 0.6 && (social?.redditPostCount ?? 0) >= 3;

    case "AWARD_OR_RECOGNITION":
      // Not collected yet.
      return false;

    case "TRANSPARENT_LEADERSHIP":
      // Not collected yet (we have only linkedinRecentPostSentiment).
      return social?.linkedinRecentPostSentiment != null && social.linkedinRecentPostSentiment >= 0.7;

    default:
      return false;
  }
}

function applyCalibrationGuardToLLM(
  llmResponse: LLMScoringResponse,
  args: {
    agentResults: ScoringInput["agentResults"];
    appliedRules: HardRule[];
    signalGreenFlags: Array<{ id: string; label: string; bonus: number }>;
  }
): LLMScoringResponse {
  const copy: LLMScoringResponse = JSON.parse(JSON.stringify(llmResponse));

  const hasNegativeForDimension = (dimension: keyof ScoreBreakdown): boolean => {
    const ids = args.appliedRules.map((r) => r.id);
    switch (dimension) {
      case "legitimacy":
        return ids.some((id) =>
          ["NO_GOV_REGISTRATION", "DIRECTOR_RISK_FLAG", "DOMAIN_TOO_NEW"].includes(id)
        );
      case "employeeSentiment":
        return ids.some((id) => ["LOW_GLASSDOOR_RATING", "SALARY_DELAY_SIGNALS"].includes(id));
      case "hiringHealth":
        return ids.some((id) => ["GHOST_JOB_DETECTED", "OFFER_RESCIND_PATTERN"].includes(id));
      case "layoffRisk":
        return ids.some((id) => ["RECENT_LAYOFF", "LINKEDIN_HEADCOUNT_DROP"].includes(id));
      case "cultureAndManagement":
        return ids.some((id) => ["LOW_GLASSDOOR_RATING", "SALARY_DELAY_SIGNALS"].includes(id));
      case "growthTrajectory":
        return ids.some((id) => ["FUNDING_RUNWAY_RISK"].includes(id));
      default:
        return false;
    }
  };

  const hasPositiveForDimension = (dimension: keyof ScoreBreakdown): boolean => {
    const ids = args.signalGreenFlags.map((g) => g.id);
    switch (dimension) {
      case "employeeSentiment":
        return ids.some((id) =>
          ["HIGH_GLASSDOOR_RATING", "EXCEPTIONAL_GLASSDOOR_RATING", "SALARY_PAID_ON_TIME", "POSITIVE_REDDIT_SENTIMENT"].includes(id)
        );
      case "hiringHealth":
        return ids.some((id) => ["ACTIVE_HIRING_SURGE"].includes(id));
      case "growthTrajectory":
        return ids.some((id) => ["RECENT_FUNDING"].includes(id));
      case "cultureAndManagement":
        return ids.some((id) =>
          ["TRANSPARENT_LEADERSHIP", "HIGH_GLASSDOOR_RATING", "EXCEPTIONAL_GLASSDOOR_RATING", "SALARY_PAID_ON_TIME", "POSITIVE_REDDIT_SENTIMENT"].includes(id)
        );
      case "layoffRisk":
        return ids.some((id) => ["RECENT_FUNDING", "NO_LAYOFF_SIGNALS"].includes(id));
      case "legitimacy":
        return false;
      default:
        return false;
    }
  };

  (Object.keys(copy.subScores) as Array<keyof LLMScoringResponse["subScores"]>).forEach((k) => {
    const hasNeg = hasNegativeForDimension(k);
    const hasPos = hasPositiveForDimension(k);

    // No signals either way → exactly neutral, not pessimistic
    if (!hasNeg && !hasPos) copy.subScores[k].rawScore = 5.0;

    // Only positive signals → floor to mildly positive
    if (!hasNeg && hasPos) copy.subScores[k].rawScore = Math.max(copy.subScores[k].rawScore, 6.0);

    // Only allow below 5 if there is at least one negative signal
    if (!hasNeg && copy.subScores[k].rawScore < 5.0) copy.subScores[k].rawScore = 5.0;
  });

  return copy;
}

function dedupeRules(rules: HardRule[]): HardRule[] {
  const byId = new Map<string, HardRule>();
  for (const r of rules) {
    const prev = byId.get(r.id);
    if (!prev) {
      byId.set(r.id, r);
      continue;
    }
    // If duplicated, keep the larger impact rule
    if (r.type === "deduction" && prev.type === "deduction") {
      if (r.value > prev.value) byId.set(r.id, r);
      continue;
    }
    // Prefer caps over deductions only if it's stricter
    if (r.type === "cap" && prev.type === "cap") {
      if (r.value < prev.value) byId.set(r.id, r);
      continue;
    }
  }
  return [...byId.values()];
}

// --------------------------------------------------------------
// LLM CALL — Groq primary, Gemini fallback
// --------------------------------------------------------------

async function callLLMWithFallback(context: string): Promise<LLMScoringResponse> {
  if (process.env.GEMINI_API_KEY) {
    try {
      return await callGemini(context);
    } catch (geminiError) {
      console.warn("[engine] Gemini failed:", geminiError);
    }
  }

  if (!process.env.GROQ_API_KEY) {
    throw new Error("Scoring LLM unavailable. Set GEMINI_API_KEY for the free Gemini tier.");
  }

  try {
    return await callGroq(context);
  } catch (groqError) {
    console.warn("[engine] Groq failed, falling back to Gemini:", groqError);
    try {
      return await callGemini(context);
    } catch (geminiError) {
      console.error("[engine] Both LLMs failed:", geminiError);
      throw new Error("Scoring LLM unavailable — both Groq and Gemini failed.");
    }
  }
}

// --------------------------------------------------------------
// GROQ CALL
// --------------------------------------------------------------

async function callGroq(context: string): Promise<LLMScoringResponse> {
  const groq = new OpenAI({
    apiKey: process.env.GROQ_API_KEY,
    baseURL: process.env.GROQ_BASE_URL ?? "https://api.groq.com/openai/v1",
  });

  const completion = await groq.chat.completions.create({
    model: GROQ_MODEL,
    max_tokens: 2048,
    temperature: 0.2, // Low temp for consistent scoring
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: SCORING_SYSTEM_PROMPT + "\n\n" + JSON_SCHEMA_INSTRUCTIONS },
      { role: "user",   content: context },
    ],
  });

  const raw = completion.choices[0]?.message?.content;
  if (!raw) throw new Error("Groq returned empty response");
  return parseAndValidateLLMResponse(raw);
}

// --------------------------------------------------------------
// GEMINI CALL
// --------------------------------------------------------------

async function callGemini(context: string): Promise<LLMScoringResponse> {
  const gemini = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);
  const model = gemini.getGenerativeModel({
    model: GEMINI_MODEL,
    generationConfig: {
      responseMimeType: "application/json",
      temperature: 0.2,
      maxOutputTokens: 2048,
    },
  });

  const prompt = [
    SCORING_SYSTEM_PROMPT,
    JSON_SCHEMA_INSTRUCTIONS,
    "---",
    context,
  ].join("\n\n");

  const result = await model.generateContent(prompt);
  const raw = result.response.text();
  if (!raw) throw new Error("Gemini returned empty response");
  return parseAndValidateLLMResponse(raw);
}

// --------------------------------------------------------------
// JSON SCHEMA INSTRUCTIONS — injected into every LLM prompt
// --------------------------------------------------------------

const JSON_SCHEMA_INSTRUCTIONS = `
Respond ONLY with a JSON object in exactly this structure:

SCORING CALIBRATION (0–10):
- 0–2: Active crisis (fraud, mass layoffs this week, salary not paid)
- 3–4: Clear red flags, multiple complaints, declining signals
- 5: Neutral — insufficient data or mixed signals (use this when you genuinely don't know)
- 6: Mildly positive — no red flags, some good signals
- 7: Good — solid reviews, stable hiring, positive sentiment
- 8: Strong — multiple strong positive indicators across sources
- 9–10: Exceptional — rare, only for overwhelming positive evidence

IMPORTANT:
- Actively look for positive signals. If the company has strong reviews, stable hiring, recent funding, or low complaints — reflect that with a score above 6.
- Do NOT default to 5 when data is neutral; 5 means unknown/insufficient data. 6 means mildly positive evidence found.
- If you have no negative data, do NOT score below 5. Absence of red flags is itself a mild positive.

{
  "subScores": {
    "legitimacy":           { "rawScore": <0-10>, "rationale": "<1-2 sentences>" },
    "employeeSentiment":    { "rawScore": <0-10>, "rationale": "<1-2 sentences>" },
    "hiringHealth":         { "rawScore": <0-10>, "rationale": "<1-2 sentences>" },
    "layoffRisk":           { "rawScore": <0-10>, "rationale": "<1-2 sentences>" },
    "cultureAndManagement": { "rawScore": <0-10>, "rationale": "<1-2 sentences>" },
    "growthTrajectory":     { "rawScore": <0-10>, "rationale": "<1-2 sentences>" }
  },
  "redFlags": [
    {
      "label":     "<short flag title>",
      "detail":    "<1-2 sentence explanation citing specific data>",
      "severity":  "CRITICAL|HIGH|MEDIUM|LOW",
      "source":    "<data source name>",
      "sourceUrl": "<url or null>",
      "eventDate": "<ISO date or null>",
      "referenceQuote": "<exact quote from the context proving this flag>"
    }
  ],
  "greenFlags": [
    {
      "label":     "<short flag title>",
      "detail":    "<1-2 sentence explanation>",
      "severity":  "LOW",
      "source":    "<data source name>",
      "sourceUrl": "<url or null>",
      "eventDate": "<ISO date or null>",
      "referenceQuote": "<exact quote from the context proving this flag>"
    }
  ],
  "aiVerdict": "<3-5 sentences. Brutally honest. Actionable. Written like a trusted friend in HR.>"
  ,
  "applyVerdict": "STRONG_YES|YES|CAUTION|NO|HARD_NO",
  "applyReasons": ["<2-4 short reasons, max 10 words each>"],
  "applyWarnings": ["<1-3 short warnings to verify before joining>"]
}

Rules:
- rawScore must be a number between 0 and 10 (one decimal place)
- redFlags and greenFlags can be empty arrays but must be present
- Every red flag detail must cite a specific data source
- Always end aiVerdict with:
  "Green flags to note: <comma-separated list>."
  "Red flags to note: <comma-separated list>."
  If there are no green flags, say "No notable green flags found in available data."
  If there are no red flags, say "No major red flags detected based on available data."
- Do not include any text outside the JSON object
`.trim();

// --------------------------------------------------------------
// PARSE + VALIDATE LLM RESPONSE
// --------------------------------------------------------------

function parseAndValidateLLMResponse(raw: string): LLMScoringResponse {
  // Strip markdown fences if model ignored instructions
  const cleaned = raw
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  let parsed: LLMScoringResponse;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error(`LLM returned invalid JSON: ${cleaned.slice(0, 200)}`);
  }

  // Basic shape validation
  if (!parsed.subScores)  throw new Error("LLM response missing subScores");
  if (!parsed.aiVerdict)  throw new Error("LLM response missing aiVerdict");
  if (!Array.isArray(parsed.redFlags))   parsed.redFlags   = [];
  if (!Array.isArray(parsed.greenFlags)) parsed.greenFlags = [];

  // Clamp all raw scores to 0–10
  for (const key of Object.keys(parsed.subScores) as Array<keyof LLMScoringResponse["subScores"]>) {
    parsed.subScores[key].rawScore = clampScore(parsed.subScores[key].rawScore);
  }

  return parsed;
}

// --------------------------------------------------------------
// RULE EVALUATION + BREAKDOWN BUILDING
// --------------------------------------------------------------

function evaluateHardRules(
  agentResults: ScoringInput["agentResults"]
): {
  appliedRules: HardRule[];
  hardRuleSignals: { salaryDelaySignals: boolean; offerRescindPattern: boolean };
} {
  const { gov, layoff, web, hiring } = agentResults;

  const appliedRules: HardRule[] = [];

  // Check each hard rule condition
  if (gov && gov.registrationFound === false) {
    appliedRules.push(HARD_RULES.find((r) => r.id === "NO_GOV_REGISTRATION")!);
  }
  if (
    layoff?.recentLayoffDetected === true &&
    layoff.recentLayoffDate &&
    (Date.now() - new Date(layoff.recentLayoffDate).getTime()) / 86400000 < LAYOFF.RECENT_LAYOFF_DAYS
  ) {
    appliedRules.push(HARD_RULES.find((r) => r.id === "RECENT_LAYOFF")!);
  }
  if (
    web?.glassdoorRating !== null &&
    web?.glassdoorRating !== undefined &&
    web.glassdoorRating < SENTIMENT.GLASSDOOR_FLOOR &&
    (web.glassdoorReviewCount ?? 0) >= SENTIMENT.MIN_GLASSDOOR_REVIEWS
  ) {
    appliedRules.push(HARD_RULES.find((r) => r.id === "LOW_GLASSDOOR_RATING")!);
  }
  if (hiring && hiring.ghostJobsDetected > 0) {
    appliedRules.push(HARD_RULES.find((r) => r.id === "GHOST_JOB_DETECTED")!);
  }
  if (gov?.directorRiskFlag === true) {
    appliedRules.push(HARD_RULES.find((r) => r.id === "DIRECTOR_RISK_FLAG")!);
  }
  if (
    layoff?.linkedinHeadcountDelta90d !== null &&
    layoff?.linkedinHeadcountDelta90d !== undefined &&
    layoff.linkedinHeadcountDelta90d < -(LAYOFF.HEADCOUNT_DROP_THRESHOLD * 100)
  ) {
    appliedRules.push(HARD_RULES.find((r) => r.id === "LINKEDIN_HEADCOUNT_DROP")!);
  }
  if (gov?.domainAgeYears != null && gov.domainAgeYears < 1) {
    appliedRules.push(HARD_RULES.find((r) => r.id === "DOMAIN_TOO_NEW")!);
  }

  const salaryDelaySignals = detectPatternInSamples(
    agentResults,
    [
      "salary delayed",
      "salary delay",
      "delayed salary",
      "not paid",
      "unpaid salary",
      "late salary",
      "salary not credited",
      "payment delayed",
    ],
    3
  );
  if (salaryDelaySignals) {
    appliedRules.push(HARD_RULES.find((r) => r.id === "SALARY_DELAY_SIGNALS")!);
  }

  const offerRescindPattern = detectPatternInSamples(
    agentResults,
    [
      "offer rescinded",
      "rescinded offer",
      "offer revoked",
      "offer withdrawn",
      "offer cancelled",
      "offer canceled",
    ],
    2,
    90
  );
  if (offerRescindPattern) {
    appliedRules.push(HARD_RULES.find((r) => r.id === "OFFER_RESCIND_PATTERN")!);
  }

  if (detectFundingRunwayRisk(agentResults)) {
    appliedRules.push(HARD_RULES.find((r) => r.id === "FUNDING_RUNWAY_RISK")!);
  }

  if (detectFakeReviewSpike(agentResults)) {
    appliedRules.push(HARD_RULES.find((r) => r.id === "FAKE_REVIEW_SPIKE")!);
  }

  return { appliedRules, hardRuleSignals: { salaryDelaySignals, offerRescindPattern } };
}

function buildScoreBreakdown(
  llmResponse: LLMScoringResponse,
  foundedYear: number | null,
  appliedRules: HardRule[]
): ScoreBreakdown {
  const weights = getDimensionWeights(foundedYear);
  return {
    legitimacy:           buildSubScore(llmResponse.subScores.legitimacy,           weights.legitimacy,           appliedRules),
    employeeSentiment:    buildSubScore(llmResponse.subScores.employeeSentiment,    weights.employeeSentiment,    appliedRules),
    hiringHealth:         buildSubScore(llmResponse.subScores.hiringHealth,         weights.hiringHealth,         appliedRules),
    layoffRisk:           buildSubScore(llmResponse.subScores.layoffRisk,           weights.layoffRisk,           appliedRules),
    cultureAndManagement: buildSubScore(llmResponse.subScores.cultureAndManagement, weights.cultureAndManagement, appliedRules),
    growthTrajectory:     buildSubScore(llmResponse.subScores.growthTrajectory,     weights.growthTrajectory,     appliedRules),
  };
}

function buildSubScore(
  llm: LLMSubScore,
  weight: number,
  appliedRules: HardRule[]
): SubScore {
  const penaltyRule = appliedRules.find((r) => r.type === "deduction");
  return {
    rawScore:      roundScore(llm.rawScore),
    weight,
    weightedScore: roundScore(llm.rawScore * weight),
    rationale:     llm.rationale,
    penaltyApplied: appliedRules.length > 0,
    penaltyReason: penaltyRule?.description ?? null,
  };
}

// --------------------------------------------------------------
// HELPERS
// --------------------------------------------------------------

function mapLLMFlag(f: LLMFlag, index: number, isRedFlag: boolean): Flag {
  return {
    id: `llm-${isRedFlag ? "red" : "green"}-${index}`,
    label:     f.label,
    detail:    f.detail,
    severity:  FlagSeverity[f.severity] ?? FlagSeverity.MEDIUM,
    source:    (DataSource[f.source as keyof typeof DataSource] ?? DataSource.GOOGLE_NEWS),
    sourceUrl: f.sourceUrl ?? null,
    eventDate: f.eventDate ?? null,
    referenceQuote: f.referenceQuote ?? null,
    triggeredHardRule: false,
  };
}

function mapSignalGreenFlag(
  f: { id: string; label: string; bonus: number; emoji?: string },
  index: number
): Flag {
  return {
    id: `signal-green-${index}-${f.id.toLowerCase()}`,
    label: f.label,
    detail: `${f.label}. This rule-based positive signal added +${f.bonus.toFixed(1)} to the score.`,
    severity: FlagSeverity.LOW,
    source: sourceForSignalGreenFlag(f.id),
    sourceUrl: null,
    eventDate: null,
    referenceQuote: null,
    triggeredHardRule: false,
  };
}

function sourceForSignalGreenFlag(id: string): DataSource {
  if (id.includes("GLASSDOOR")) return DataSource.GLASSDOOR;
  if (id.includes("HIRING") || id.includes("LINKEDIN")) return DataSource.LINKEDIN;
  if (id.includes("FUNDING")) return DataSource.CRUNCHBASE;
  if (id.includes("LAYOFF")) return DataSource.LAYOFFS_FYI;
  if (id.includes("REDDIT")) return DataSource.REDDIT;
  return DataSource.GOOGLE_NEWS;
}

function dedupeFlags(flags: Flag[]): Flag[] {
  const seen = new Set<string>();
  const unique: Flag[] = [];
  for (const flag of flags) {
    const key = flag.label.toLowerCase().trim();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(flag);
  }
  return unique;
}

function deriveLegitimacyStatus(
  agentResults: ScoringInput["agentResults"]
): LegitimacyStatus {
  const gov = agentResults.gov;
  if (!gov) return LegitimacyStatus.UNVERIFIED;
  if (!gov.registrationFound)    return LegitimacyStatus.LIKELY_FAKE;
  if (gov.directorRiskFlag)      return LegitimacyStatus.UNVERIFIED;
  if (!gov.filingsCurrentYear)   return LegitimacyStatus.UNVERIFIED;
  return LegitimacyStatus.VERIFIED;
}

function detectPatternInSamples(
  agentResults: ScoringInput["agentResults"],
  phrases: string[],
  minMentions: number,
  withinDays?: number
): boolean {
  const now = Date.now();
  const phraseSet = phrases.map((p) => p.toLowerCase());
  const samples = [
    ...(agentResults.web?.rawSamples ?? []),
    ...(agentResults.social?.rawSamples ?? []),
  ];

  let hits = 0;
  for (const s of samples) {
    if (withinDays && s.date) {
      const ageDays = (now - new Date(s.date).getTime()) / 86400000;
      if (ageDays > withinDays) continue;
    }
    const hay = (s.excerpt ?? "").toLowerCase();
    if (!hay) continue;
    if (phraseSet.some((p) => hay.includes(p))) hits += 1;
    if (hits >= minMentions) return true;
  }
  return false;
}

function detectFundingRunwayRisk(agentResults: ScoringInput["agentResults"]): boolean {
  const { layoff, hiring, web } = agentResults;
  if (!layoff?.lastFundingDate) return false;
  const ageDays = (Date.now() - new Date(layoff.lastFundingDate).getTime()) / 86400000;
  const ageMonths = ageDays / 30.4;
  if (ageMonths <= 18) return false;

  // "No revenue signals" is not a first-class field; use conservative proxies.
  const hasRecentPositiveNews = (web?.googleNewsHeadlines ?? []).some((h) =>
    /revenue|profit|profitable|cash flow|ebitda|ipo|acquisition|acquired|merger|raises|funding/i.test(h.title)
  );
  const hiringLooksFrozen =
    (hiring?.totalOpenRoles ?? null) !== null &&
    (hiring?.totalOpenRoles ?? 0) < 2 &&
    (hiring?.hiringTrend ?? "unknown") !== "growing";

  return !hasRecentPositiveNews && hiringLooksFrozen;
}

function detectFakeReviewSpike(_agentResults: ScoringInput["agentResults"]): boolean {
  // Current agent schema does not include rating time-series or star distribution.
  return false;
}

function computeJobSeekerSafetyScore(args: {
  scoreBreakdown: ScoreBreakdown;
  hardRuleSignals: { salaryDelaySignals: boolean; offerRescindPattern: boolean };
}): number {
  const salaryDelaySafety = args.hardRuleSignals.salaryDelaySignals ? 2.0 : 7.0;
  const offerStabilitySafety = args.hardRuleSignals.offerRescindPattern ? 3.0 : 7.0;
  const layoffSafety = args.scoreBreakdown.layoffRisk.rawScore;
  const cultureSafety = roundScore(
    clampScore((args.scoreBreakdown.employeeSentiment.rawScore + args.scoreBreakdown.cultureAndManagement.rawScore) / 2)
  );

  const score =
    salaryDelaySafety * 0.35 +
    offerStabilitySafety * 0.25 +
    layoffSafety * 0.25 +
    cultureSafety * 0.15;

  return roundScore(clampScore(score));
}
