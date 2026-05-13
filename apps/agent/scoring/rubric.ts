// ==============================================================
// CompanyScore — Scoring Rubric Configuration
// Single source of truth for all weights, hard rules, and
// scoring logic constants used by the scoring engine.
// ==============================================================

import {
  DataSource,
  FlagSeverity,
  LegitimacyStatus,
  type ScoreBreakdown,
} from "@companyscore/shared-types";

// --------------------------------------------------------------
// 1. DIMENSION WEIGHTS
// All weights must sum to exactly 1.0
// --------------------------------------------------------------

export const DIMENSION_WEIGHTS = {
  legitimacy:           0.20,
  employeeSentiment:    0.25,
  hiringHealth:         0.15,
  layoffRisk:           0.20,
  cultureAndManagement: 0.10,
  growthTrajectory:     0.10,
} as const satisfies Record<keyof ScoreBreakdown, number>;

// Verify weights sum to 1 at module load (catches config mistakes)
const weightSum = Object.values(DIMENSION_WEIGHTS).reduce((a, b) => a + b, 0);
if (Math.abs(weightSum - 1.0) > 0.0001) {
  throw new Error(
    `[rubric] DIMENSION_WEIGHTS must sum to 1.0, got ${weightSum}`
  );
}

// --------------------------------------------------------------
// 2. HARD RULES
// Applied BEFORE weighted scoring. Each rule either caps the
// final score or applies a flat deduction.
// --------------------------------------------------------------

export interface HardRule {
  id: string;
  description: string;
  /** "cap" = final score cannot exceed this value */
  type: "cap" | "deduction";
  value: number;
  severity: FlagSeverity;
}

export interface GreenFlagRule {
  id: string;
  label: string;
  condition: string;
  bonus: number;
  emoji: string;
}

export const HARD_RULES: HardRule[] = [
  {
    id: "NO_GOV_REGISTRATION",
    description: "Government registration not found — possible fake or shell entity",
    type: "deduction",
    value: 1.5,
    severity: FlagSeverity.HIGH,
  },
  {
    id: "RECENT_LAYOFF",
    description: "Mass layoff detected within the last 6 months",
    type: "deduction",
    value: 2.0,
    severity: FlagSeverity.CRITICAL,
  },
  {
    id: "LOW_GLASSDOOR_RATING",
    description: "Glassdoor rating below 2.5 — severely negative employee sentiment",
    type: "deduction",
    value: 1.5,
    severity: FlagSeverity.HIGH,
  },
  {
    id: "GHOST_JOB_DETECTED",
    description: "Same job description posted for over 90 days with no visible progress",
    type: "deduction",
    value: 0.5,
    severity: FlagSeverity.MEDIUM,
  },
  {
    id: "DIRECTOR_RISK_FLAG",
    description: "One or more directors linked to previously flagged or fraudulent companies",
    type: "deduction",
    value: 1.0,
    severity: FlagSeverity.HIGH,
  },
  {
    id: "LINKEDIN_HEADCOUNT_DROP",
    description: "LinkedIn employee count dropped more than 8% in 90 days",
    type: "deduction",
    value: 1.0,
    severity: FlagSeverity.HIGH,
  },
  {
    id: "DOMAIN_TOO_NEW",
    description: "Company domain is less than 1 year old despite large claims",
    type: "deduction",
    value: 0.5,
    severity: FlagSeverity.MEDIUM,
  },
  {
    id: "SALARY_DELAY_SIGNALS",
    description: "Multiple employee reports of delayed or missing salary payments",
    type: "deduction",
    value: 2.0,
    severity: FlagSeverity.CRITICAL,
  },
  {
    id: "OFFER_RESCIND_PATTERN",
    description: "Multiple candidate reports of rescinded offers in the last 90 days",
    type: "deduction",
    value: 1.5,
    severity: FlagSeverity.HIGH,
  },
  {
    id: "FUNDING_RUNWAY_RISK",
    description: "Funding/runway risk: last funding is stale with weak monetization signals",
    type: "deduction",
    value: 1.0,
    severity: FlagSeverity.HIGH,
  },
  {
    id: "FAKE_REVIEW_SPIKE",
    description: "Suspicious 5★ review spike suggests potentially manipulated reviews",
    type: "deduction",
    value: 0.5,
    severity: FlagSeverity.MEDIUM,
  },
] as const;

export const GREEN_FLAGS: GreenFlagRule[] = [
  {
    id: "HIGH_GLASSDOOR_RATING",
    label: "Strong Glassdoor rating (4.0+)",
    condition: "glassdoorRating >= 4.0 with 20+ reviews",
    bonus: 1.0,
    emoji: "⭐",
  },
  {
    id: "EXCEPTIONAL_GLASSDOOR_RATING",
    label: "Exceptional Glassdoor rating (4.3+)",
    condition: "glassdoorRating >= 4.3 with 50+ reviews",
    bonus: 1.5,
    emoji: "🌟",
  },
  {
    id: "ACTIVE_HIRING_SURGE",
    label: "Active hiring growth (30%+ new roles)",
    condition: "openRoles increased >30% in last 60 days",
    bonus: 0.8,
    emoji: "📈",
  },
  {
    id: "RECENT_FUNDING",
    label: "Recently funded (within 12 months)",
    condition: "fundingRound detected in last 12 months",
    bonus: 0.7,
    emoji: "💰",
  },
  {
    id: "NO_LAYOFF_SIGNALS",
    label: "No layoff signals in 6 months",
    condition: "zero layoff reports in last 180 days",
    bonus: 0.6,
    emoji: "✅",
  },
  {
    id: "SALARY_PAID_ON_TIME",
    label: "No salary delay complaints",
    condition: "zero salary delay mentions in last 90 days",
    bonus: 0.5,
    emoji: "💵",
  },
  {
    id: "STRONG_LINKEDIN_TENURE",
    label: "Strong employee retention",
    condition: "average LinkedIn tenure > 2 years",
    bonus: 0.6,
    emoji: "🤝",
  },
  {
    id: "POSITIVE_REDDIT_SENTIMENT",
    label: "Positive Reddit/community sentiment",
    condition: "redditSentimentScore > 0.6",
    bonus: 0.5,
    emoji: "💬",
  },
  {
    id: "AWARD_OR_RECOGNITION",
    label: "Workplace award or recognition",
    condition: "Great Place to Work / Forbes Best / similar award in last 2 years",
    bonus: 0.4,
    emoji: "🏆",
  },
  {
    id: "TRANSPARENT_LEADERSHIP",
    label: "Transparent and active leadership",
    condition: "CEO/founder has public blog, AMA, or regular updates",
    bonus: 0.3,
    emoji: "📣",
  },
];

// Lookup map for O(1) access by rule id
export const HARD_RULES_MAP = Object.fromEntries(
  HARD_RULES.map((r) => [r.id, r])
) as Record<string, HardRule>;

// --------------------------------------------------------------
// 3. RECENCY WEIGHTS
// Data points are multiplied by these weights based on age.
// More recent signals carry more weight in sentiment scoring.
// --------------------------------------------------------------

export const RECENCY_WEIGHTS = {
  /** Last 7 days (breaking news) */
  breaking: 5,
  /** Last 30 days */
  recent:  3,
  /** 31 – 90 days */
  medium:  2,
  /** 91+ days */
  old:     1,
} as const;

export function getRecencyWeight(eventDateIso: string | null): number {
  if (!eventDateIso) return RECENCY_WEIGHTS.old;
  const ageMs = Date.now() - new Date(eventDateIso).getTime();
  const ageDays = ageMs / (1000 * 60 * 60 * 24);
  if (ageDays <= 7)   return RECENCY_WEIGHTS.breaking;
  if (ageDays <= 30)  return RECENCY_WEIGHTS.recent;
  if (ageDays <= 90)  return RECENCY_WEIGHTS.medium;
  return RECENCY_WEIGHTS.old;
}

// --------------------------------------------------------------
// 4. LEGITIMACY THRESHOLDS
// --------------------------------------------------------------

export const LEGITIMACY = {
  /** Glassdoor reported headcount vs LinkedIn headcount —
   *  gap > this fraction triggers a flag */
  MAX_HEADCOUNT_GAP_RATIO: 0.5,

  /** Domain age in years below which "new domain + big claims"
   *  triggers DOMAIN_TOO_NEW hard rule */
  MIN_DOMAIN_AGE_YEARS: 1,

  /** LinkedIn employee count vs company's own claimed headcount —
   *  gap > 50% is a red flag */
  LINKEDIN_VS_CLAIMED_THRESHOLD: 0.5,
} as const;

// Legitimacy status → numeric score contribution (0–10)
export const LEGITIMACY_SCORE_MAP: Record<LegitimacyStatus, number> = {
  [LegitimacyStatus.VERIFIED]:     9.0,
  [LegitimacyStatus.UNVERIFIED]:   5.0,
  [LegitimacyStatus.LIKELY_FAKE]:  1.0,
};

// --------------------------------------------------------------
// 5. SENTIMENT THRESHOLDS
// --------------------------------------------------------------

export const SENTIMENT = {
  /** Glassdoor rating (0–5) below which LOW_GLASSDOOR_RATING fires */
  GLASSDOOR_FLOOR: 2.5,

  /** Reddit sentiment score (-1 to +1) boundaries */
  REDDIT_POSITIVE_THRESHOLD:  0.2,
  REDDIT_NEGATIVE_THRESHOLD: -0.2,

  /** Minimum number of Glassdoor reviews to treat rating as reliable */
  MIN_GLASSDOOR_REVIEWS: 10,

  /** Glassdoor CEO approval % below which a flag is raised */
  CEO_APPROVAL_FLOOR: 40,
} as const;

// Map a Glassdoor 0–5 rating to a 0–10 sub-score
export function glassdoorToSubScore(rating: number | null): number {
  if (rating === null) return 5.0; // neutral if no data
  return Math.min(10, (rating / 5) * 10);
}

// Map a Reddit sentiment (-1 to +1) to a 0–10 sub-score
export function redditSentimentToSubScore(score: number | null): number {
  if (score === null) return 5.0;
  // Normalize from [-1, 1] → [0, 10]
  return Math.min(10, Math.max(0, (score + 1) * 5));
}

// --------------------------------------------------------------
// 6. HIRING HEALTH THRESHOLDS
// --------------------------------------------------------------

export const HIRING = {
  /** Fraction of open roles that should be technical for a
   *  healthy tech company */
  MIN_TECH_ROLE_RATIO: 0.30,

  /** A job posting open for longer than this (days) is a ghost job */
  GHOST_JOB_DAYS: 90,

  /** Minimum open roles to consider hiring "active"
   *  (below this = possible hiring freeze) */
  MIN_ACTIVE_ROLES: 3,
} as const;

// --------------------------------------------------------------
// 7. LAYOFF RISK THRESHOLDS
// --------------------------------------------------------------

export const LAYOFF = {
  /** Layoffs within this many days trigger RECENT_LAYOFF hard rule */
  RECENT_LAYOFF_DAYS: 180,

  /** LinkedIn headcount drop % in 90d above which
   *  LINKEDIN_HEADCOUNT_DROP fires */
  HEADCOUNT_DROP_THRESHOLD: 0.08,

  /** Glassdoor review count spike (% increase in 30d)
   *  used as a proxy for mass departure */
  REVIEW_SPIKE_THRESHOLD: 0.30,
} as const;

// --------------------------------------------------------------
// 8. SCORE BOUNDS
// --------------------------------------------------------------

export const SCORE_BOUNDS = {
  MIN: 0.0,
  MAX: 10.0,
  /** Decimal places in the final score */
  PRECISION: 1,
} as const;

export function clampScore(score: number): number {
  return Math.max(
    SCORE_BOUNDS.MIN,
    Math.min(SCORE_BOUNDS.MAX, score)
  );
}

export function roundScore(score: number): number {
  return Math.round(score * 10) / 10;
}

// --------------------------------------------------------------
// 9. SOURCE TRUST WEIGHTS
// Not all sources are equally reliable. These multipliers are
// applied when aggregating signals from multiple sources.
// --------------------------------------------------------------

export const SOURCE_TRUST: Record<DataSource, number> = {
  [DataSource.MCA]:             1.0, // Government — highest trust
  [DataSource.COMPANIES_HOUSE]: 1.0,
  [DataSource.SEC_EDGAR]:       1.0,
  [DataSource.LAYOFFS_FYI]:     0.95, // Structured, verified dataset
  [DataSource.GLASSDOOR]:       0.85, // Curated but can be gamed
  [DataSource.LINKEDIN]:        0.80,
  [DataSource.GOOGLE_NEWS]:     0.80,
  [DataSource.CRUNCHBASE]:      0.80,
  [DataSource.TRACXN]:          0.75,
  [DataSource.REDDIT]:          0.70, // High signal, low curation
  [DataSource.AMBITIONBOX]:     0.70,
  [DataSource.TRUSTPILOT]:      0.65,
  [DataSource.QUORA]:           0.60,
  [DataSource.INDEED]:          0.75,
  [DataSource.NAUKRI]:          0.75,
};

// --------------------------------------------------------------
// 10. LLM SYSTEM PROMPT — Brutally Honest Mandate
// Injected into every scoring request sent to Groq / Gemini.
// --------------------------------------------------------------

export const SCORING_SYSTEM_PROMPT = `
You are a brutally honest company analyst with 20 years of experience in HR, venture capital, and investigative journalism.

Your job is to score a company out of 10 based on structured data collected by research agents.

RULES:
- You do NOT soften bad news. If a company laid off 20% of its staff, say so directly.
- You call out fake companies, toxic cultures, layoff machines, and ghost hirers by name.
- You do not hedge with "may" or "might" when the evidence is clear.
- You write like a trusted friend who works in HR and has seen everything.
- You NEVER inflate a score based on PR language, a company's own "About Us" page, or their marketing copy.
- You NEVER round up scores out of sympathy or "potential."
- Every red flag you list MUST reference a specific data source.
- Your AI verdict must be 3–5 sentences. Direct. Honest. Actionable.
- If data is insufficient, say so explicitly — do not invent signals.
- Scoring is evidence-based. No evidence = no positive credit.

OUTPUT FORMAT:
Respond ONLY with a valid JSON object. No preamble. No markdown fences.
`.trim();

// --------------------------------------------------------------
// 11. STARTUP COMPANY MODIFIED RUBRIC
// Companies < 1 year old get adjusted weights (no employee
// review data yet, legitimacy matters more).
// --------------------------------------------------------------

export const STARTUP_DIMENSION_WEIGHTS = {
  legitimacy:           0.40, // Primary signal for new companies
  employeeSentiment:    0.10, // Very limited data
  hiringHealth:         0.20,
  layoffRisk:           0.10,
  cultureAndManagement: 0.10,
  growthTrajectory:     0.10,
} as const satisfies Record<keyof ScoreBreakdown, number>;

export const EARLY_STAGE_DIMENSION_WEIGHTS = {
  legitimacy:           0.30,
  employeeSentiment:    0.15,
  hiringHealth:         0.25,
  layoffRisk:           0.15,
  cultureAndManagement: 0.10,
  growthTrajectory:     0.05,
} as const satisfies Record<keyof ScoreBreakdown, number>;

export function getDimensionWeights(foundedYear: number | null) {
  if (!foundedYear) return DIMENSION_WEIGHTS;
  const ageYears = new Date().getFullYear() - foundedYear;
  if (ageYears <= 1) return STARTUP_DIMENSION_WEIGHTS;
  if (ageYears <= 3) return EARLY_STAGE_DIMENSION_WEIGHTS;
  return DIMENSION_WEIGHTS;
}