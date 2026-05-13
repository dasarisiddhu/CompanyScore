"use client";

// =============================================================================
// CompanyScore — Report Page  /report/[id]
//
// Aesthetic: Dark editorial / Bloomberg terminal
// Real-time SSE streaming — agents complete one by one, UI updates live.
// Sections: Header → Score Meter → Flags → AI Verdict → Agent Cards → Sources
// =============================================================================

import { useEffect, useRef, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  CompanyReport,
  Flag,
  DataSource,
  FlagSeverity,
  SSEEvent,
  SSEEventType,
  AgentStatus,
  ReportStatus,
} from "@companyscore/shared-types";
import { ScoreMeter, ScorePill, ScoreMeterSkeleton } from "@/components/ScoreMeter";
import { ApplyVerdictBox } from "@/components/ApplyVerdictBox";
import { OpenRolesSection } from "@/components/OpenRolesSection";

// ─── Fonts (add to layout if not already) ─────────────────────────────────────
// Playfair Display — serif headline
// DM Mono — monospace labels
// DM Sans — body copy

// =============================================================================
// Sub-components
// =============================================================================

// ─── Flag Badge ───────────────────────────────────────────────────────────────

function FlagBadge({ flag }: { flag: Flag }) {
  const isRed = flag.severity === FlagSeverity.CRITICAL || flag.severity === FlagSeverity.HIGH;
  const color = isRed ? "#ff4d4f" : flag.severity === FlagSeverity.MEDIUM ? "#ff8c42" : "#ffd166";
  const bg = isRed ? "#ff4d4f14" : flag.severity === FlagSeverity.MEDIUM ? "#ff8c4214" : "#ffd16614";

  return (
    <div
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: "10px",
        padding: "12px 14px",
        background: bg,
        border: `1px solid ${color}30`,
        borderLeft: `3px solid ${color}`,
        borderRadius: "6px",
      }}
    >
      <span style={{ fontSize: "14px", flexShrink: 0, marginTop: 1 }}>
        {isRed ? "⚠️" : "ℹ️"}
      </span>
      <div>
        <p
          style={{
            fontFamily: "'DM Mono', monospace",
            fontSize: "11px",
            fontWeight: 600,
            color,
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            marginBottom: "4px",
          }}
        >
          {flag.severity} · {flag.source}
        </p>
        <p style={{ fontSize: "13px", color: "#c8c8d8", lineHeight: 1.5 }}>{flag.detail}</p>
        {flag.eventDate && (
          <p
            style={{
              fontFamily: "'DM Mono', monospace",
              fontSize: "10px",
              color: "#555568",
              marginTop: "4px",
            }}
          >
            {new Date(flag.eventDate).toLocaleDateString("en-US", {
              year: "numeric",
              month: "short",
              day: "numeric",
            })}
          </p>
        )}
      </div>
    </div>
  );
}

// ─── Green Signal ─────────────────────────────────────────────────────────────

function GreenSignal({ text }: { text: string }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "10px",
        padding: "10px 14px",
        background: "#e8ff4710",
        border: "1px solid #e8ff4730",
        borderLeft: "3px solid #e8ff47",
        borderRadius: "6px",
      }}
    >
      <span style={{ fontSize: "13px", flexShrink: 0 }}>✓</span>
      <p style={{ fontSize: "13px", color: "#c8c8d8", lineHeight: 1.5 }}>{text}</p>
    </div>
  );
}

// ─── Agent Progress Card ──────────────────────────────────────────────────────

interface AgentCardProps {
  name: string;
  icon: string;
  status: AgentStatus;
  summary?: string;
  sources?: number;
}

function AgentCard({ name, icon, status, summary, sources }: AgentCardProps) {
  const isRunning = status === AgentStatus.RUNNING;
  const isDone = status === AgentStatus.COMPLETED;
  const isFailed = status === AgentStatus.FAILED;

  const statusColor = isDone
    ? "#e8ff47"
    : isFailed
    ? "#ff4d4f"
    : isRunning
    ? "#6ee7f7"
    : "#2a2a36";

  return (
    <div
      style={{
        background: "#0f0f16",
        border: `1px solid ${isDone ? "#e8ff4720" : isRunning ? "#6ee7f730" : "#1c1c26"}`,
        borderRadius: "10px",
        padding: "16px",
        transition: "border-color 0.4s ease",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px" }}>
        <span style={{ fontSize: "18px" }}>{icon}</span>
        <span
          style={{
            fontFamily: "'DM Mono', monospace",
            fontSize: "11px",
            fontWeight: 600,
            color: "#8a8a9a",
            textTransform: "uppercase",
            letterSpacing: "0.1em",
            flex: 1,
          }}
        >
          {name}
        </span>

        {/* Status indicator */}
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          {isRunning && (
            <>
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: "50%",
                  background: "#6ee7f7",
                  boxShadow: "0 0 8px #6ee7f7",
                  animation: "pulse 1s ease infinite",
                }}
              />
              <span
                style={{
                  fontFamily: "'DM Mono', monospace",
                  fontSize: "9px",
                  color: "#6ee7f7",
                  letterSpacing: "0.1em",
                }}
              >
                RUNNING
              </span>
            </>
          )}
          {isDone && (
            <span
              style={{
                fontFamily: "'DM Mono', monospace",
                fontSize: "9px",
                color: statusColor,
                letterSpacing: "0.1em",
              }}
            >
              ✓ DONE
            </span>
          )}
          {isFailed && (
            <span
              style={{
                fontFamily: "'DM Mono', monospace",
                fontSize: "9px",
                color: statusColor,
                letterSpacing: "0.1em",
              }}
            >
              ✕ FAILED
            </span>
          )}
          {status === AgentStatus.PENDING && (
            <span
              style={{
                fontFamily: "'DM Mono', monospace",
                fontSize: "9px",
                color: "#3a3a4a",
                letterSpacing: "0.1em",
              }}
            >
              QUEUED
            </span>
          )}
        </div>
      </div>

      {/* Loading shimmer */}
      {isRunning && (
        <div
          style={{
            height: "2px",
            background: "linear-gradient(90deg, transparent, #6ee7f7, transparent)",
            backgroundSize: "200% 100%",
            animation: "shimmer 1.4s ease infinite",
            borderRadius: "2px",
            marginBottom: "8px",
          }}
        />
      )}

      {/* Summary */}
      {summary && (
        <p
          style={{
            fontSize: "12px",
            color: "#6a6a7a",
            lineHeight: 1.6,
            marginTop: "4px",
          }}
        >
          {summary}
        </p>
      )}

      {/* Source count */}
      {sources !== undefined && sources > 0 && (
        <p
          style={{
            fontFamily: "'DM Mono', monospace",
            fontSize: "10px",
            color: "#3a3a4a",
            marginTop: "8px",
          }}
        >
          {sources} source{sources !== 1 ? "s" : ""} checked
        </p>
      )}
    </div>
  );
}

// ─── Source Pill ──────────────────────────────────────────────────────────────

function SourcePill({ name, url }: { name: string; url?: string }) {
  const content = (
    <span
      style={{
        fontFamily: "'DM Mono', monospace",
        fontSize: "10px",
        color: "#6a6a7a",
        padding: "4px 10px",
        border: "1px solid #1c1c26",
        borderRadius: "999px",
        display: "inline-block",
        letterSpacing: "0.05em",
        transition: "color 0.2s, border-color 0.2s",
      }}
      onMouseEnter={(e) => {
        (e.target as HTMLElement).style.color = "#e8ff47";
        (e.target as HTMLElement).style.borderColor = "#e8ff4740";
      }}
      onMouseLeave={(e) => {
        (e.target as HTMLElement).style.color = "#6a6a7a";
        (e.target as HTMLElement).style.borderColor = "#1c1c26";
      }}
    >
      {name}
    </span>
  );

  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }}>
      {content}
    </a>
  ) : (
    content
  );
}

// ─── Section Heading ──────────────────────────────────────────────────────────

function SectionHead({ label }: { label: string }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "12px",
        marginBottom: "16px",
      }}
    >
      <span
        style={{
          fontFamily: "'DM Mono', monospace",
          fontSize: "10px",
          fontWeight: 600,
          color: "#3a3a4a",
          letterSpacing: "0.2em",
          textTransform: "uppercase",
        }}
      >
        {label}
      </span>
      <div style={{ flex: 1, height: "1px", background: "#1c1c26" }} />
    </div>
  );
}

// ─── Progress Bar (overall) ───────────────────────────────────────────────────

function ProgressBar({ progress }: { progress: number }) {
  return (
    <div style={{ width: "100%", height: "2px", background: "#1c1c26", borderRadius: "2px" }}>
      <div
        style={{
          height: "100%",
          width: `${progress}%`,
          background: "linear-gradient(90deg, #6ee7f7, #e8ff47)",
          borderRadius: "2px",
          transition: "width 0.6s cubic-bezier(0.16, 1, 0.3, 1)",
          boxShadow: "0 0 8px #e8ff4780",
        }}
      />
    </div>
  );
}

// =============================================================================
// Agent state machine (SSE-driven)
// =============================================================================

interface AgentState {
  gov: AgentStatus;
  web: AgentStatus;
  social: AgentStatus;
  hiring: AgentStatus;
  layoff: AgentStatus;
}

const INITIAL_AGENTS: AgentState = {
  gov: AgentStatus.PENDING,
  web: AgentStatus.PENDING,
  social: AgentStatus.PENDING,
  hiring: AgentStatus.PENDING,
  layoff: AgentStatus.PENDING,
};

type ReportLookupResponse = Partial<CompanyReport> & {
  id?: string;
  status?: ReportStatus;
  progress?: number;
  currentAgent?: keyof AgentState | string | null;
  error?: string;
};

function isCompletedReport(data: ReportLookupResponse): data is CompanyReport {
  return (
    data.status === ReportStatus.COMPLETED &&
    Boolean((data as CompanyReport).company) &&
    Boolean((data as CompanyReport).scoreBreakdown)
  );
}

function clampProgress(value: number): number {
  return Math.max(0, Math.min(100, value));
}

// =============================================================================
// Main Page
// =============================================================================

export default function ReportPage() {
  const params = useParams();
  const router = useRouter();
  const reportId = params?.id as string;

  const [report, setReport] = useState<CompanyReport | null>(null);
  const [agents, setAgents] = useState<AgentState>(INITIAL_AGENTS);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState<ReportStatus>(ReportStatus.QUEUED);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);

  const esRef = useRef<EventSource | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startRef = useRef<number>(Date.now());

  const applyReportLookup = useCallback((data: ReportLookupResponse) => {
    if (isCompletedReport(data)) {
      setReport(data);
      setProgress(100);
      setStatus(ReportStatus.COMPLETED);
      setError(null);
      if (timerRef.current) clearInterval(timerRef.current);
      esRef.current?.close();
      return true;
    }

    if (data.status) setStatus(data.status);
    if (typeof data.progress === "number") {
      setProgress((prev) => Math.max(prev, clampProgress(data.progress ?? 0)));
    }
    if (data.error) setError(data.error);
    return false;
  }, []);

  // ── Elapsed timer ──────────────────────────────────────────────────────────
  useEffect(() => {
    timerRef.current = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startRef.current) / 1000));
    }, 1000);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  // ── SSE connection ─────────────────────────────────────────────────────────
  const connect = useCallback(() => {
    if (!reportId) return;

    // First check if report is cached
    fetch(`/api/report/${reportId}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data: ReportLookupResponse) => {
        if (applyReportLookup(data)) {
          return;
        }
        // Not cached — open SSE
        openSSE();
      })
      .catch(() => openSSE());
  }, [reportId, applyReportLookup]); // eslint-disable-line react-hooks/exhaustive-deps

  function openSSE() {
    esRef.current?.close();
    const es = new EventSource(`/api/report/${reportId}/stream`);
    esRef.current = es;

    es.onmessage = (e) => {
      try {
        const event: SSEEvent = JSON.parse(e.data);
        handleSSEEvent(event);
      } catch {
        console.error("SSE parse error", e.data);
      }
    };

    es.onerror = () => {
      es.close();
      setError("Connection lost. Retrying…");
      setTimeout(openSSE, 3000);
    };
  }

  function handleSSEEvent(event: SSEEvent) {
    const data = event.data ?? {
      progress: event.progress,
      status: undefined,
      message: event.message,
      agent: event.agent,
      report: event.report,
    };

    const eventProgress = typeof data.progress === "number" ? data.progress : event.progress;
    if (typeof eventProgress === "number") {
      setProgress((prev) => Math.max(prev, clampProgress(eventProgress)));
    }

    switch (event.type) {
      case SSEEventType.PROGRESS:
        setStatus(data.status ?? ReportStatus.PROCESSING);
        break;

      case SSEEventType.AGENT_START:
        if (data.agent) {
          setAgents((prev) => ({ ...prev, [data.agent!]: AgentStatus.RUNNING }));
        }
        setError(null);
        break;

      case SSEEventType.AGENT_COMPLETE:
        if (data.agent) {
          setAgents((prev) => ({ ...prev, [data.agent!]: AgentStatus.COMPLETED }));
        }
        break;

      case SSEEventType.AGENT_ERROR:
        if (data.agent) {
          setAgents((prev) => ({ ...prev, [data.agent!]: AgentStatus.FAILED }));
        }
        break;

      case SSEEventType.SCORING_START:
      case SSEEventType.SCORING_DONE:
        setStatus(ReportStatus.PROCESSING);
        setError(null);
        break;

      case SSEEventType.REPORT_READY:
        if (!data.report) break;
        setReport(data.report);
        setStatus(ReportStatus.COMPLETED);
        setProgress(100);
        if (timerRef.current) clearInterval(timerRef.current);
        esRef.current?.close();
        break;

      case SSEEventType.ERROR:
        setError(data.message ?? event.error ?? "Something went wrong.");
        setStatus(ReportStatus.FAILED);
        if (timerRef.current) clearInterval(timerRef.current);
        esRef.current?.close();
        break;
    }
  }

  useEffect(() => {
    connect();
    return () => {
      esRef.current?.close();
    };
  }, [connect]);

  useEffect(() => {
    if (!reportId || report || status === ReportStatus.COMPLETED || status === ReportStatus.FAILED) {
      return;
    }

    const poll = setInterval(() => {
      fetch(`/api/report/${reportId}`, { cache: "no-store" })
        .then((r) => r.json())
        .then((data: ReportLookupResponse) => {
          applyReportLookup(data);
        })
        .catch(() => {
          // SSE retry handles transient network errors.
        });
    }, 4000);

    return () => clearInterval(poll);
  }, [reportId, report, status, applyReportLookup]);

  // ── Loading state ──────────────────────────────────────────────────────────
  const isLoading = status !== ReportStatus.COMPLETED && status !== ReportStatus.FAILED;

  // ==========================================================================
  // Render
  // ==========================================================================

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,700;1,700&family=DM+Mono:wght@400;500;600&family=DM+Sans:wght@400;500&display=swap');

        * { box-sizing: border-box; margin: 0; padding: 0; }

        body {
          background: #0a0a0b;
          color: #e0e0ee;
          font-family: 'DM Sans', sans-serif;
          min-height: 100vh;
        }

        @keyframes pulse {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.5; transform: scale(0.8); }
        }

        @keyframes shimmer {
          0% { background-position: 200% 0; }
          100% { background-position: -200% 0; }
        }

        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(16px); }
          to { opacity: 1; transform: translateY(0); }
        }

        .fadeUp { animation: fadeUp 0.5s ease forwards; }

        ::selection { background: #e8ff4730; color: #e8ff47; }
        ::-webkit-scrollbar { width: 4px; }
        ::-webkit-scrollbar-track { background: #0a0a0b; }
        ::-webkit-scrollbar-thumb { background: #2a2a36; border-radius: 4px; }
      `}</style>

      <div
        style={{
          minHeight: "100vh",
          background: "#0a0a0b",
          paddingBottom: "80px",
        }}
      >
        {/* ── Top progress bar ── */}
        {isLoading && (
          <div style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 100 }}>
            <ProgressBar progress={progress} />
          </div>
        )}

        {/* ── Nav ── */}
        <nav
          style={{
            borderBottom: "1px solid #1c1c26",
            padding: "0 24px",
            height: 52,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            position: "sticky",
            top: 0,
            background: "#0a0a0b",
            zIndex: 50,
          }}
        >
          <Link href="/" style={{ textDecoration: "none" }}>
            <span
              style={{
                fontFamily: "'DM Mono', monospace",
                fontSize: "13px",
                fontWeight: 600,
                color: "#e8ff47",
                letterSpacing: "0.05em",
              }}
            >
              CS↗
            </span>
          </Link>

          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            {isLoading && (
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background: "#6ee7f7",
                    boxShadow: "0 0 8px #6ee7f7",
                    animation: "pulse 1s ease infinite",
                  }}
                />
                <span
                  style={{
                    fontFamily: "'DM Mono', monospace",
                    fontSize: "11px",
                    color: "#6ee7f7",
                    letterSpacing: "0.1em",
                  }}
                >
                  ANALYZING · {elapsed}s
                </span>
              </div>
            )}

            {report && (
              <button
                onClick={() => {
                  window.open(`/api/report/${reportId}/pdf`, "_blank");
                }}
                style={{
                  fontFamily: "'DM Mono', monospace",
                  fontSize: "10px",
                  letterSpacing: "0.1em",
                  color: "#6a6a7a",
                  background: "none",
                  border: "1px solid #2a2a36",
                  borderRadius: "6px",
                  padding: "6px 12px",
                  cursor: "pointer",
                }}
              >
                ↓ PDF
              </button>
            )}
          </div>
        </nav>

        <div style={{ maxWidth: 900, margin: "0 auto", padding: "0 24px" }}>

          {/* ================================================================
              LOADING STATE — agents in progress
          ================================================================ */}
          {isLoading && !report && (
            <div
              style={{ paddingTop: 64, display: "flex", flexDirection: "column", gap: "40px" }}
              className="fadeUp"
            >
              {/* Company identity */}
              <div>
                <div
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "8px",
                    padding: "4px 12px",
                    border: "1px solid #1c1c26",
                    borderRadius: "999px",
                    marginBottom: "20px",
                  }}
                >
                  <span
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: "50%",
                      background: "#6ee7f7",
                      animation: "pulse 1s ease infinite",
                    }}
                  />
                  <span
                    style={{
                      fontFamily: "'DM Mono', monospace",
                      fontSize: "10px",
                      color: "#6ee7f7",
                      letterSpacing: "0.15em",
                    }}
                  >
                    RUNNING ANALYSIS
                  </span>
                </div>

                <h1
                  style={{
                    fontFamily: "'Playfair Display', serif",
                    fontSize: "clamp(28px, 5vw, 48px)",
                    fontWeight: 700,
                    color: "#e0e0ee",
                    lineHeight: 1.1,
                    marginBottom: "8px",
                  }}
                >
                  Fetching company data…
                </h1>
                <p
                  style={{
                    fontFamily: "'DM Mono', monospace",
                    fontSize: "12px",
                    color: "#3a3a4a",
                  }}
                >
                  Report ID: {reportId}
                </p>
              </div>

              {/* Score skeleton */}
              <div style={{ display: "flex", justifyContent: "center" }}>
                <ScoreMeterSkeleton size="lg" />
              </div>

              {/* Progress: {progress}% */}
              <div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    marginBottom: "8px",
                  }}
                >
                  <span
                    style={{
                      fontFamily: "'DM Mono', monospace",
                      fontSize: "10px",
                      color: "#3a3a4a",
                      letterSpacing: "0.1em",
                    }}
                  >
                    OVERALL PROGRESS
                  </span>
                  <span
                    style={{
                      fontFamily: "'DM Mono', monospace",
                      fontSize: "10px",
                      color: "#6ee7f7",
                    }}
                  >
                    {Math.round(progress)}%
                  </span>
                </div>
                <ProgressBar progress={progress} />
              </div>

              {/* Agent cards */}
              <div>
                <SectionHead label="Intelligence Agents" />
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
                    gap: "12px",
                  }}
                >
                  <AgentCard name="Gov / Legitimacy" icon="🏛️" status={agents.gov} />
                  <AgentCard name="Web Sentiment" icon="🌐" status={agents.web} />
                  <AgentCard name="Social Signals" icon="💬" status={agents.social} />
                  <AgentCard name="Hiring Health" icon="👔" status={agents.hiring} />
                  <AgentCard name="Layoff Risk" icon="📉" status={agents.layoff} />
                </div>
              </div>

              {error && (
                <div
                  style={{
                    padding: "12px 16px",
                    background: "#ff4d4f14",
                    border: "1px solid #ff4d4f30",
                    borderRadius: "8px",
                    fontFamily: "'DM Mono', monospace",
                    fontSize: "12px",
                    color: "#ff4d4f",
                  }}
                >
                  {error}
                </div>
              )}
            </div>
          )}

          {/* ================================================================
              ERROR STATE
          ================================================================ */}
          {status === ReportStatus.FAILED && (
            <div
              style={{
                paddingTop: 80,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: "20px",
                textAlign: "center",
              }}
            >
              <p style={{ fontSize: "40px" }}>💥</p>
              <h2
                style={{
                  fontFamily: "'Playfair Display', serif",
                  fontSize: "28px",
                  color: "#ff4d4f",
                }}
              >
                Analysis Failed
              </h2>
              <p style={{ color: "#6a6a7a", maxWidth: 400 }}>
                {error ?? "Something went wrong while analysing this company."}
              </p>
              <button
                onClick={() => router.push("/")}
                style={{
                  fontFamily: "'DM Mono', monospace",
                  fontSize: "12px",
                  letterSpacing: "0.1em",
                  padding: "10px 24px",
                  background: "#e8ff47",
                  color: "#0a0a0b",
                  border: "none",
                  borderRadius: "8px",
                  cursor: "pointer",
                  fontWeight: 600,
                }}
              >
                ← TRY AGAIN
              </button>
            </div>
          )}

          {/* ================================================================
              REPORT STATE — fully loaded
          ================================================================ */}
          {report && (
            <div
              style={{ paddingTop: 48, display: "flex", flexDirection: "column", gap: "56px" }}
              className="fadeUp"
            >

              {/* ── 1. Company Header ── */}
              <section>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    marginBottom: "20px",
                  }}
                >
                  <span
                    style={{
                      fontFamily: "'DM Mono', monospace",
                      fontSize: "10px",
                      color: "#3a3a4a",
                      letterSpacing: "0.15em",
                    }}
                  >
                    COMPANYSCORE REPORT
                  </span>
                  <span style={{ color: "#2a2a36", fontSize: "10px" }}>·</span>
                  <span
                    style={{
                      fontFamily: "'DM Mono', monospace",
                      fontSize: "10px",
                      color: "#3a3a4a",
                    }}
                  >
                    {new Date(report.createdAt).toLocaleDateString("en-US", {
                      year: "numeric",
                      month: "long",
                      day: "numeric",
                    })}
                  </span>
                </div>

                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    flexWrap: "wrap",
                    gap: "24px",
                  }}
                >
                  <div>
                    <h1
                      style={{
                        fontFamily: "'Playfair Display', serif",
                        fontSize: "clamp(32px, 6vw, 56px)",
                        fontWeight: 700,
                        color: "#e0e0ee",
                        lineHeight: 1.05,
                        marginBottom: "12px",
                      }}
                    >
                      {report.company.name}
                    </h1>

                    <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                      {report.company.industry && (
                        <span
                          style={{
                            fontFamily: "'DM Mono', monospace",
                            fontSize: "10px",
                            color: "#6a6a7a",
                            padding: "3px 10px",
                            border: "1px solid #1c1c26",
                            borderRadius: "999px",
                          }}
                        >
                          {report.company.industry}
                        </span>
                      )}
                      {report.company.region && (
                        <span
                          style={{
                            fontFamily: "'DM Mono', monospace",
                            fontSize: "10px",
                            color: "#6a6a7a",
                            padding: "3px 10px",
                            border: "1px solid #1c1c26",
                            borderRadius: "999px",
                          }}
                        >
                          {report.company.region}
                        </span>
                      )}
                      {report.company.headcount && (
                        <span
                          style={{
                            fontFamily: "'DM Mono', monospace",
                            fontSize: "10px",
                            color: "#6a6a7a",
                            padding: "3px 10px",
                            border: "1px solid #1c1c26",
                            borderRadius: "999px",
                          }}
                        >
                          ~{report.company.headcount.toLocaleString()} employees
                        </span>
                      )}
                      <ScorePill score={report.finalScore ?? 0} />
                    </div>
                  </div>
                </div>
              </section>

              {/* ── 2. Score Meter ── */}
              <section style={{ display: "flex", justifyContent: "center" }}>
                <ScoreMeter
                  score={report.finalScore ?? 0}
                  breakdown={report.scoreBreakdown}
                  size="lg"
                  animate
                  showBreakdown={false}
                />
              </section>

              {/* ── 3. SHOULD YOU APPLY? (always show) ── */}
              <ApplyVerdictBox
                verdict={report.applyVerdict ?? "CAUTION"}
                reasons={(report.applyReasons ?? []).length ? (report.applyReasons ?? []) : ["Insufficient data — verify before applying", "Check offer terms and team details"]}
                warnings={(report.applyWarnings ?? []).length ? (report.applyWarnings ?? []) : ["Confirm offer letter terms in writing"]}
              />

              {/* ── 4. OPEN ROLES breakdown ── */}
              <OpenRolesSection openRoles={report.openRoles ?? null} isIndia={report.company.region === "IN"} />

              {/* ── 2.1 Signals Summary (PDF-friendly) ── */}
              <section>
                <SectionHead label="Signals Summary" />
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "14px",
                  }}
                >
                  <div
                    style={{
                      background: "#0f0f16",
                      border: "1px solid #1c1c26",
                      borderRadius: "12px",
                      padding: "18px",
                    }}
                  >
                    <p
                      style={{
                        fontFamily: "'DM Mono', monospace",
                        fontSize: "10px",
                        letterSpacing: "0.18em",
                        color: "#e8ff47",
                        marginBottom: "12px",
                      }}
                    >
                      ✅ GREEN FLAGS
                    </p>
                    {(report.signalGreenFlags?.length ?? 0) > 0 ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                        {report.signalGreenFlags!.map((g) => (
                          <GreenSignal
                            key={g.id}
                            text={`${g.emoji ? g.emoji + " " : ""}${g.label} (+${g.bonus.toFixed(1)})`}
                          />
                        ))}
                      </div>
                    ) : (
                      <p style={{ fontSize: "13px", color: "#6a6a7a", lineHeight: 1.6 }}>
                        No strong positive signals detected — this may indicate limited data availability, not
                        necessarily a red flag.
                      </p>
                    )}
                  </div>

                  <div
                    style={{
                      background: "#0f0f16",
                      border: "1px solid #1c1c26",
                      borderRadius: "12px",
                      padding: "18px",
                    }}
                  >
                    <p
                      style={{
                        fontFamily: "'DM Mono', monospace",
                        fontSize: "10px",
                        letterSpacing: "0.18em",
                        color: "#ff4d4f",
                        marginBottom: "12px",
                      }}
                    >
                      ⚠️ RED FLAGS
                    </p>
                    {(report.signalRedFlags?.length ?? 0) > 0 ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                        {report.signalRedFlags!.map((r) => (
                          <FlagBadge
                            key={r.id}
                            flag={{
                              id: r.id,
                              label: r.id,
                              detail: `${r.label} (-${r.deduction.toFixed(1)})`,
                              severity: FlagSeverity.HIGH,
                              source: DataSource.MCA,
                              sourceUrl: null,
                              eventDate: null,
                              referenceQuote: null,
                              triggeredHardRule: true,
                            }}
                          />
                        ))}
                      </div>
                    ) : (
                      <p style={{ fontSize: "13px", color: "#6a6a7a", lineHeight: 1.6 }}>
                        No major red flags detected based on available data.
                      </p>
                    )}
                  </div>
                </div>
              </section>

              {/* ── 6. Score breakdown (dimensions) ── */}
              <section>
                <SectionHead label="Score Breakdown" />
                <div
                  style={{
                    background: "#0f0f16",
                    border: "1px solid #1c1c26",
                    borderRadius: "12px",
                    padding: "18px",
                  }}
                >
                  {(Object.entries(report.scoreBreakdown) as [string, any][]).map(([key, sub]) => (
                    <div key={key} style={{ marginBottom: 12 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                        <span
                          style={{
                            fontFamily: "'DM Mono', monospace",
                            fontSize: "10px",
                            letterSpacing: "0.14em",
                            color: "#8a8a9a",
                            textTransform: "uppercase",
                          }}
                        >
                          {key.replace(/([A-Z])/g, " $1")}
                        </span>
                        <span style={{ fontFamily: "'DM Mono', monospace", fontSize: "11px", color: "#e8ff47" }}>
                          {Number(sub.rawScore).toFixed(1)}
                        </span>
                      </div>
                      <div style={{ height: 4, background: "#1c1c26", borderRadius: 2, overflow: "hidden" }}>
                        <div
                          style={{
                            height: "100%",
                            width: `${Math.min(100, Math.max(0, (Number(sub.rawScore) / 10) * 100))}%`,
                            background: "#e8ff47",
                            borderRadius: 2,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* ── 7. AI Verdict ── */}
              {report.aiVerdict && (
                <section>
                  <SectionHead label="AI Verdict" />
                  <div
                    style={{
                      background: "#0f0f16",
                      border: "1px solid #1c1c26",
                      borderRadius: "12px",
                      padding: "28px 32px",
                      position: "relative",
                      overflow: "hidden",
                    }}
                  >
                    {/* Decorative quote mark */}
                    <span
                      style={{
                        position: "absolute",
                        top: -8,
                        left: 20,
                        fontFamily: "'Playfair Display', serif",
                        fontSize: "80px",
                        color: "#e8ff4710",
                        lineHeight: 1,
                        userSelect: "none",
                      }}
                    >
                      &quot;
                    </span>
                    <p
                      style={{
                        fontFamily: "'Playfair Display', serif",
                        fontSize: "clamp(15px, 2vw, 18px)",
                        fontStyle: "italic",
                        color: "#c8c8d8",
                        lineHeight: 1.7,
                        position: "relative",
                        zIndex: 1,
                      }}
                    >
                      {report.aiVerdict}
                    </p>
                    <p
                      style={{
                        fontFamily: "'DM Mono', monospace",
                        fontSize: "10px",
                        color: "#3a3a4a",
                        marginTop: "16px",
                        letterSpacing: "0.1em",
                      }}
                    >
                      Generated by Llama 3.3 70B via Groq · Not financial advice
                    </p>
                  </div>
                </section>
              )}

              {/* ── 4. Red Flags ── */}
              {report.redFlags && report.redFlags.length > 0 && (
                <section>
                  <SectionHead label={`Red Flags (${report.redFlags.length})`} />
                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    {report.redFlags.map((flag, i) => (
                      <FlagBadge key={i} flag={flag} />
                    ))}
                  </div>
                </section>
              )}

              {/* ── 5. Green Signals ── */}
              {report.greenFlags && report.greenFlags.length > 0 && (
                <section>
                  <SectionHead label={`Green Signals (${report.greenFlags.length})`} />
                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    {report.greenFlags.map((flag, i) => (
                      <GreenSignal key={i} text={flag.detail} />
                    ))}
                  </div>
                </section>
              )}

              {/* ── 6. Agent Summary Cards (completed) ── */}
              <section>
                <SectionHead label="Intelligence Agents" />
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
                    gap: "12px",
                  }}
                >
                  <AgentCard
                    name="Gov / Legitimacy"
                    icon="🏛️"
                    status={AgentStatus.COMPLETED}
                    summary={report.agentResults?.gov?.summary}
                    sources={report.agentResults?.gov?.sourcesChecked}
                  />
                  <AgentCard
                    name="Web Sentiment"
                    icon="🌐"
                    status={AgentStatus.COMPLETED}
                    summary={report.agentResults?.web?.summary}
                    sources={report.agentResults?.web?.sourcesChecked}
                  />
                  <AgentCard
                    name="Social Signals"
                    icon="💬"
                    status={AgentStatus.COMPLETED}
                    summary={report.agentResults?.social?.summary}
                    sources={report.agentResults?.social?.sourcesChecked}
                  />
                  <AgentCard
                    name="Hiring Health"
                    icon="👔"
                    status={AgentStatus.COMPLETED}
                    summary={report.agentResults?.hiring?.summary}
                    sources={report.agentResults?.hiring?.sourcesChecked}
                  />
                  <AgentCard
                    name="Layoff Risk"
                    icon="📉"
                    status={AgentStatus.COMPLETED}
                    summary={report.agentResults?.layoff?.summary}
                    sources={report.agentResults?.layoff?.sourcesChecked}
                  />
                </div>
              </section>

              {/* ── 7. Sources ── */}
              {report.sources && report.sources.length > 0 && (
                <section>
                  <SectionHead label={`Sources (${report.sources.length})`} />
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                    {report.sources.map((src, i) => (
                      <SourcePill key={i} name={src.source.replace(/_/g, " ")} url={src.sourceUrl ?? undefined} />
                    ))}
                  </div>
                </section>
              )}

              {/* ── 8. Disclaimer ── */}
              <section>
                <div
                  style={{
                    borderTop: "1px solid #1c1c26",
                    paddingTop: "24px",
                    display: "flex",
                    flexDirection: "column",
                    gap: "8px",
                  }}
                >
                  <p
                    style={{
                      fontFamily: "'DM Mono', monospace",
                      fontSize: "10px",
                      color: "#3a3a4a",
                      lineHeight: 1.7,
                      maxWidth: 640,
                    }}
                  >
                    This report is generated automatically from public data sources and AI analysis.
                    It is not financial, legal, or employment advice. Scores may not reflect the
                    full picture. Always do your own due diligence before making decisions.
                  </p>
                  <p
                    style={{
                      fontFamily: "'DM Mono', monospace",
                      fontSize: "10px",
                      color: "#2a2a36",
                    }}
                  >
                    Report ID: {reportId} · Generated in {elapsed}s
                  </p>
                </div>
              </section>

            </div>
          )}
        </div>
      </div>
    </>
  );
}
