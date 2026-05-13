export type Region = "IN" | "UK" | "US" | "GLOBAL";

export enum ReportStatus {
  QUEUED = "queued",
  PROCESSING = "processing",
  IN_PROGRESS = "processing",
  COMPLETE = "completed",
  COMPLETED = "completed",
  FAILED = "failed",
}

export enum AgentStatus {
  PENDING = "pending",
  RUNNING = "running",
  DONE = "done",
  COMPLETED = "done",
  FAILED = "failed",
}

export enum SSEEventType {
  PROGRESS = "progress",
  AGENT_START = "agent:started",
  AGENT_COMPLETE = "agent:done",
  AGENT_ERROR = "agent:failed",
  SCORING_START = "scoring:started",
  SCORING_DONE = "scoring:done",
  REPORT_READY = "report:ready",
  ERROR = "error",
}

export enum DataSource {
  REDDIT = "REDDIT",
  GLASSDOOR = "GLASSDOOR",
  QUORA = "QUORA",
  LINKEDIN = "LINKEDIN",
  GOOGLE_NEWS = "GOOGLE_NEWS",
  TRUSTPILOT = "TRUSTPILOT",
  AMBITIONBOX = "AMBITIONBOX",
  MCA = "MCA",
  COMPANIES_HOUSE = "COMPANIES_HOUSE",
  SEC_EDGAR = "SEC_EDGAR",
  LAYOFFS_FYI = "LAYOFFS_FYI",
  TRACXN = "TRACXN",
  CRUNCHBASE = "CRUNCHBASE",
  INDEED = "INDEED",
  NAUKRI = "NAUKRI",
}

export enum FlagSeverity {
  CRITICAL = "CRITICAL",
  HIGH = "HIGH",
  MEDIUM = "MEDIUM",
  LOW = "LOW",
}

export enum LegitimacyStatus {
  VERIFIED = "VERIFIED",
  UNVERIFIED = "UNVERIFIED",
  LIKELY_FAKE = "LIKELY_FAKE",
}

export interface CompanyIdentity {
  name: string;
  domain?: string | null;
  website?: string | null;
  region: Region;
  sourceUrl?: string | null;
  logoUrl?: string | null;
  industry?: string | null;
  headcount?: number | null;
  founded?: number | null;
  size?: string | null;
  headquarters?: string | null;
  aliases?: string[];
}

export interface DisambiguationCandidate {
  id: string;
  name: string;
  domain: string;
  snippet: string;
  sourceUrl: string;
  confidence: number;
  region?: Region;
  logoUrl?: string | null;
  industry?: string | null;
  headcount?: number | null;
}

export interface SearchRequest {
  companyName: string;
  domain?: string;
  websiteUrl?: string;
  registrationNumber?: string;
  region?: Region;
  userId?: string;
  selectedCandidateId?: string;
}

export interface DisambiguateRequest extends SearchRequest {
  reportId?: string;
}

export interface SearchResponse {
  query: string;
  candidates: DisambiguationCandidate[];
  totalFound: number;
}

export type SampleSentiment = "positive" | "neutral" | "negative";

export interface RawDataSample {
  source: DataSource;
  excerpt: string;
  url: string | null;
  date: string | null;
  sentiment: SampleSentiment | string | null;
}

export interface SourceSummary {
  source: DataSource;
  dataPoints: number;
  fetchedAt: string;
  cached: boolean;
  sourceUrl?: string | null;
}

export interface BaseAgentResult {
  status: AgentStatus;
  rawSamples: RawDataSample[];
  error: string | null;
  summary?: string;
  sourcesChecked?: number;
}

export interface GovAgentResult extends BaseAgentResult {
  legitimacyStatus: LegitimacyStatus;
  registrationFound: boolean;
  registrationNumber: string | null;
  registrationDate: string | null;
  filingsCurrentYear: boolean;
  directors: Array<{ name: string; din: string | null }>;
  directorRiskFlag: boolean;
  epfoCompliant: boolean | null;
  gstRegistered: boolean | null;
  domainAgeYears: number | null;
  addressVerified: boolean | null;
  registrySource: DataSource;
}

export interface WebAgentResult extends BaseAgentResult {
  googleNewsHeadlines: Array<{ title: string; url: string; date: string }>;
  glassdoorRating: number | null;
  glassdoorReviewCount: number | null;
  glassdoorCeoApproval: number | null;
  glassdoorInterviewRating: number | null;
  trustpilotRating: number | null;
}

export interface SocialAgentResult extends BaseAgentResult {
  redditPostCount: number;
  redditSentimentScore: number | null;
  redditTopSignals: string[];
  quoraSentimentScore: number | null;
  linkedinRecentPostSentiment: number | null;
}

export type HiringTrend = "growing" | "stable" | "freezing" | "unknown";

export interface HiringAgentResult extends BaseAgentResult {
  totalOpenRoles: number | null;
  hiringTrend: HiringTrend;
  techRoleRatio: number | null;
  ghostJobsDetected: number;
  roleMismatchDetected: boolean;
  oldestJobPostingDays: number | null;
  technicalRoles?: {
    count: number;
    topTitles: string[];
    departments: string[];
  } | null;
  nonTechnicalRoles?: {
    count: number;
    topTitles: string[];
    departments: string[];
  } | null;
  designRoles?: {
    count: number;
    topTitles: string[];
  } | null;
  hiringSource?: string | null;
  rolesLastUpdated?: string | null;
  jobsPageUrl?: string | null;
}

export interface LayoffAgentResult extends BaseAgentResult {
  recentLayoffDetected: boolean;
  recentLayoffDate: string | null;
  recentLayoffHeadcount: number | null;
  recentLayoffPercent: number | null;
  linkedinHeadcountDelta90d: number | null;
  fundingStatus: string | null;
  lastFundingDate: string | null;
  lastFundingAmountUsd: number | null;
  glassdoorReviewSpike: boolean;
}

export interface AgentResults {
  gov: GovAgentResult | null;
  web: WebAgentResult | null;
  social: SocialAgentResult | null;
  hiring: HiringAgentResult | null;
  layoff: LayoffAgentResult | null;
}

export interface SubScore {
  rawScore: number;
  weight: number;
  weightedScore: number;
  rationale: string;
  penaltyApplied?: boolean;
  penaltyReason?: string | null;
}

export interface ScoreBreakdown {
  legitimacy: SubScore;
  employeeSentiment: SubScore;
  hiringHealth: SubScore;
  layoffRisk: SubScore;
  cultureAndManagement: SubScore;
  growthTrajectory: SubScore;
}

export interface Flag {
  id: string;
  label: string;
  detail: string;
  description?: string;
  severity: FlagSeverity;
  source: DataSource;
  sourceUrl: string | null;
  eventDate: string | null;
  referenceQuote?: string | null;
  triggeredHardRule?: boolean;
}

export interface GreenSignalFlag {
  id: string;
  label: string;
  bonus: number;
  emoji?: string;
}

export interface RedSignalFlag {
  id: string;
  label: string;
  deduction: number;
}

export interface ScoringInput {
  company: CompanyIdentity;
  agentResults: AgentResults;
  scoredAt: string;
}

export interface ScoringOutput {
  finalScore: number;
  /** 0–10. Job-seeker-focused safety score (offer stability, pay risk, layoff risk, culture risk). */
  jobSeekerSafetyScore?: number;
  salaryDelayDetected?: boolean;
  offerRescindDetected?: boolean;
  applyVerdict?: ApplyVerdict;
  applyReasons?: string[];
  applyWarnings?: string[];
  openRoles?: CompanyReport["openRoles"];
  /** Rule-based positive signals (bonuses applied to finalScore). */
  signalGreenFlags?: GreenSignalFlag[];
  /** Rule-based risk signals (deductions applied to finalScore). */
  signalRedFlags?: RedSignalFlag[];
  scoreBreakdown: ScoreBreakdown;
  redFlags: Flag[];
  greenFlags: Flag[];
  aiVerdict: string;
  legitimacyStatus: LegitimacyStatus;
}

export type ApplyVerdict = "STRONG_YES" | "YES" | "CAUTION" | "NO" | "HARD_NO";

export interface CompanyReport {
  id: string;
  status: ReportStatus;
  company: CompanyIdentity;
  finalScore: number | null;
  /** Optional for backward compatibility with older persisted reports. */
  jobSeekerSafetyScore?: number | null;
  /** Rule-based positive signals (bonuses applied to finalScore). */
  signalGreenFlags?: GreenSignalFlag[];
  /** Rule-based risk signals (deductions applied to finalScore). */
  signalRedFlags?: RedSignalFlag[];
  salaryDelayDetected?: boolean;
  offerRescindDetected?: boolean;
  applyVerdict?: ApplyVerdict;
  applyReasons?: string[];
  applyWarnings?: string[];
  openRoles?: {
    total: number;
    technical: { count: number; topTitles: string[]; departments: string[] };
    nonTechnical: { count: number; topTitles: string[]; departments: string[] };
    design: { count: number; topTitles: string[] };
    source: string;
    lastUpdated: string;
    jobsPageUrl: string;
  } | null;
  scoreBreakdown: ScoreBreakdown;
  legitimacyStatus: LegitimacyStatus;
  redFlags: Flag[];
  greenFlags: Flag[];
  aiVerdict: string;
  sources: SourceSummary[];
  totalDataPoints: number;
  rawSamples: RawDataSample[];
  agentResults: AgentResults;
  createdAt: string;
  updatedAt?: string;
  expiresAt: string;
  companyRebuttal: string | null;
}

export interface SSEEvent {
  type: SSEEventType | `${SSEEventType}`;
  reportId?: string;
  agent?: keyof AgentResults;
  message?: string;
  progress: number;
  report?: CompanyReport;
  error?: string;
  data?: {
    progress?: number;
    status?: ReportStatus;
    message?: string;
    agent?: keyof AgentResults;
    report?: CompanyReport;
  };
  timestamp?: number;
}
