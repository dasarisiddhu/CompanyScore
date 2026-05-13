// ==============================================================
// CompanyScore — Client State Store
// apps/web/lib/store.ts
//
// Zustand store for all client-side state:
//   • Active report (loading, progress, result)
//   • Search history (last 10 searches, stored in sessionStorage)
//   • UI state (sidebar, disambiguation modal)
//   • SSE connection lifecycle
// ==============================================================

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";

import type {
  CompanyReport,
  SSEEvent,
  DisambiguationCandidate,
} from "@companyscore/shared-types";

import {
  enqueueReport,
  streamReport,
  disambiguateReport,
  type EnqueueReportRequest,
  ApiError,
} from "./api";

// --------------------------------------------------------------
// TYPES
// --------------------------------------------------------------

export type ReportPhase =
  | "idle"
  | "searching"       // company name submitted, awaiting reportId
  | "queued"          // reportId received, job in BullMQ queue
  | "running"         // agents are running, SSE events coming in
  | "scoring"         // all agents done, LLM scoring in progress
  | "complete"        // report:ready received
  | "failed";         // error or SSE error

export interface AgentProgressItem {
  agent:   string;
  status:  "pending" | "running" | "done" | "failed";
  message: string;
}

export interface SearchHistoryEntry {
  reportId:    string;
  companyName: string;
  score:       number | null;
  searchedAt:  string; // ISO 8601
}

// --------------------------------------------------------------
// STORE SHAPE
// --------------------------------------------------------------

interface CompanyScoreState {
  // ── Active report ──────────────────────────────────────────
  phase:               ReportPhase;
  reportId:            string | null;
  report:              CompanyReport | null;
  progress:            number;                  // 0–100
  agentProgress:       AgentProgressItem[];
  currentAgentMessage: string;
  error:               string | null;

  // ── Disambiguation ─────────────────────────────────────────
  showDisambiguation:  boolean;
  candidates:          DisambiguationCandidate[];

  // ── Search history (persisted to sessionStorage) ───────────
  searchHistory:       SearchHistoryEntry[];

  // ── SSE cleanup ref (not serialised) ──────────────────────
  _sseCleanup:         (() => void) | null;

  // ── ACTIONS ────────────────────────────────────────────────
  startSearch:         (request: EnqueueReportRequest) => Promise<void>;
  selectCandidate:     (candidateId: string) => Promise<void>;
  cancelSearch:        () => void;
  retrySearch:         () => void;
  clearReport:         () => void;
  clearHistory:        () => void;
}

// --------------------------------------------------------------
// INITIAL STATE
// --------------------------------------------------------------

const INITIAL_AGENT_STATES: AgentProgressItem[] = [
  { agent: "gov",    status: "pending", message: "Government registry check" },
  { agent: "web",    status: "pending", message: "Glassdoor + News" },
  { agent: "social", status: "pending", message: "Reddit + Quora" },
  { agent: "hiring", status: "pending", message: "Job posting analysis" },
  { agent: "layoff", status: "pending", message: "Layoff risk check" },
];

// --------------------------------------------------------------
// STORE
// --------------------------------------------------------------

export const useCompanyScoreStore = create<CompanyScoreState>()(
  persist(
    (set, get) => ({
      // ── State defaults ──────────────────────────────────────
      phase:               "idle",
      reportId:            null,
      report:              null,
      progress:            0,
      agentProgress:       INITIAL_AGENT_STATES,
      currentAgentMessage: "",
      error:               null,
      showDisambiguation:  false,
      candidates:          [],
      searchHistory:       [],
      _sseCleanup:         null,

      // ── startSearch ────────────────────────────────────────
      startSearch: async (request: EnqueueReportRequest) => {
        // Cancel any existing SSE stream
        get()._sseCleanup?.();

        set({
          phase:               "searching",
          reportId:            null,
          report:              null,
          progress:            0,
          agentProgress:       INITIAL_AGENT_STATES,
          currentAgentMessage: "Looking up company…",
          error:               null,
          showDisambiguation:  false,
          candidates:          [],
          _sseCleanup:         null,
        });

        try {
          const res = await enqueueReport(request);

          // Cache hit — report already exists
          if (res.cached && res.report) {
            set({
              phase:    "complete",
              reportId: res.reportId,
              report:   res.report,
              progress: 100,
            });
            addToHistory(set, get, res.report);
            return;
          }

          set({ reportId: res.reportId, phase: "queued", progress: 5 });

          // Open SSE stream
          const cleanup = streamReport(res.reportId, {
            onOpen: () => {
              set({ phase: "running", currentAgentMessage: "Agents starting…" });
            },
            onEvent: (event: SSEEvent) => handleSSEEvent(set, get, event),
            onError: () => {
              set({
                phase: "failed",
                error: "Lost connection to report stream. Please retry.",
              });
            },
          });

          set({ _sseCleanup: cleanup });
        } catch (err) {
          const message =
            err instanceof ApiError ? err.message : "Failed to start search";
          set({ phase: "failed", error: message });
        }
      },

      // ── selectCandidate ────────────────────────────────────
      selectCandidate: async (candidateId: string) => {
        const { reportId } = get();
        if (!reportId) return;

        set({ showDisambiguation: false, phase: "queued", progress: 5 });

        try {
          await disambiguateReport({ reportId, selectedCandidateId: candidateId });

          // Re-open SSE stream after disambiguation
          const cleanup = streamReport(reportId, {
            onOpen:  () => set({ phase: "running" }),
            onEvent: (event) => handleSSEEvent(set, get, event),
            onError: () =>
              set({ phase: "failed", error: "Lost connection after disambiguation." }),
          });

          set({ _sseCleanup: cleanup });
        } catch (err) {
          const message =
            err instanceof ApiError ? err.message : "Disambiguation failed";
          set({ phase: "failed", error: message });
        }
      },

      // ── cancelSearch ───────────────────────────────────────
      cancelSearch: () => {
        get()._sseCleanup?.();
        set({
          phase:               "idle",
          reportId:            null,
          report:              null,
          progress:            0,
          agentProgress:       INITIAL_AGENT_STATES,
          currentAgentMessage: "",
          error:               null,
          _sseCleanup:         null,
        });
      },

      // ── retrySearch ────────────────────────────────────────
      retrySearch: () => {
        // Just reset to idle — the UI will re-show the search form
        get()._sseCleanup?.();
        set({
          phase:               "idle",
          error:               null,
          progress:            0,
          agentProgress:       INITIAL_AGENT_STATES,
          currentAgentMessage: "",
          _sseCleanup:         null,
        });
      },

      // ── clearReport ────────────────────────────────────────
      clearReport: () => {
        get()._sseCleanup?.();
        set({
          phase:               "idle",
          reportId:            null,
          report:              null,
          progress:            0,
          agentProgress:       INITIAL_AGENT_STATES,
          currentAgentMessage: "",
          error:               null,
          showDisambiguation:  false,
          candidates:          [],
          _sseCleanup:         null,
        });
      },

      // ── clearHistory ───────────────────────────────────────
      clearHistory: () => set({ searchHistory: [] }),
    }),

    {
      name:    "companyscore-store",
      storage: createJSONStorage(() =>
        typeof window !== "undefined" ? sessionStorage : noopStorage
      ),
      // Only persist history — never persist active report state
      partialize: (state) => ({
        searchHistory: state.searchHistory,
      }),
    }
  )
);

// --------------------------------------------------------------
// SSE EVENT HANDLER
// --------------------------------------------------------------

type SetFn = Parameters<typeof useCompanyScoreStore>[0] extends (
  fn: (state: CompanyScoreState) => CompanyScoreState
) => void
  ? never
  : (partial: Partial<CompanyScoreState> | ((s: CompanyScoreState) => Partial<CompanyScoreState>)) => void;

function handleSSEEvent(
  set: any,
  get: () => CompanyScoreState,
  event: SSEEvent
) {
  switch (event.type) {
    case "agent:started": {
      if (!event.agent) {
        set({ currentAgentMessage: event.message, progress: event.progress });
        break;
      }
      set((s: CompanyScoreState) => ({
        progress:            event.progress,
        currentAgentMessage: event.message,
        agentProgress:       s.agentProgress.map((a) =>
          a.agent === event.agent ? { ...a, status: "running", message: event.message } : a
        ),
      }));
      break;
    }

    case "agent:done": {
      if (!event.agent) {
        set({ progress: event.progress, currentAgentMessage: event.message });
        break;
      }
      set((s: CompanyScoreState) => ({
        progress:      event.progress,
        agentProgress: s.agentProgress.map((a) =>
          a.agent === event.agent ? { ...a, status: "done", message: event.message } : a
        ),
      }));
      break;
    }

    case "agent:failed": {
      if (!event.agent) break;
      set((s: CompanyScoreState) => ({
        agentProgress: s.agentProgress.map((a) =>
          a.agent === event.agent ? { ...a, status: "failed", message: event.message } : a
        ),
      }));
      break;
    }

    case "scoring:started": {
      set({ phase: "scoring", progress: event.progress, currentAgentMessage: event.message });
      break;
    }

    case "scoring:done": {
      set({ progress: event.progress, currentAgentMessage: event.message });
      break;
    }

    case "report:ready": {
      if (!event.report) break;

      get()._sseCleanup?.();
      set({
        phase:    "complete",
        report:   event.report,
        progress: 100,
        currentAgentMessage: "Report ready!",
        _sseCleanup: null,
      });

      addToHistory(set, get, event.report);
      break;
    }

    case "error": {
      get()._sseCleanup?.();
      set({
        phase:       "failed",
        error:       event.error ?? event.message,
        progress:    100,
        _sseCleanup: null,
      });
      break;
    }
  }
}

// --------------------------------------------------------------
// SEARCH HISTORY HELPER
// --------------------------------------------------------------

const MAX_HISTORY = 10;

function addToHistory(
  set:    any,
  get:    () => CompanyScoreState,
  report: CompanyReport
) {
  const entry: SearchHistoryEntry = {
    reportId:    report.id,
    companyName: report.company.name,
    score:       report.finalScore,
    searchedAt:  new Date().toISOString(),
  };

  set((s: CompanyScoreState) => ({
    searchHistory: [
      entry,
      ...s.searchHistory.filter((h) => h.reportId !== report.id),
    ].slice(0, MAX_HISTORY),
  }));
}

// --------------------------------------------------------------
// NOOP STORAGE — used during SSR (no sessionStorage available)
// --------------------------------------------------------------

const noopStorage = {
  getItem:    (_key: string) => null,
  setItem:    (_key: string, _value: string) => {},
  removeItem: (_key: string) => {},
};

// --------------------------------------------------------------
// CONVENIENCE SELECTORS
// --------------------------------------------------------------

export const selectIsLoading = (s: CompanyScoreState) =>
  s.phase === "searching" || s.phase === "queued" || s.phase === "running" || s.phase === "scoring";

export const selectIsComplete = (s: CompanyScoreState) =>
  s.phase === "complete" && s.report !== null;

export const selectIsFailed = (s: CompanyScoreState) =>
  s.phase === "failed";

export const selectProgressLabel = (s: CompanyScoreState): string => {
  switch (s.phase) {
    case "searching": return "Looking up company…";
    case "queued":    return "Queued — starting agents…";
    case "running":   return s.currentAgentMessage || "Agents running…";
    case "scoring":   return "AI scoring engine running…";
    case "complete":  return "Report ready";
    case "failed":    return "Something went wrong";
    default:          return "";
  }
};