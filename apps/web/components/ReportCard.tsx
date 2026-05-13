"use client";

// ==============================================================
// CompanyScore — ReportCard Component
// apps/web/components/ReportCard.tsx
//
// Compact card for use in search history, recent reports grid,
// and comparison views. Shows: company name, industry, score,
// legitimacy badge, top red flag, and a link to the full report.
// ==============================================================

import Link from "next/link";
import type { CompanyReport } from "@companyscore/shared-types";
import { LegitimacyStatus, FlagSeverity } from "@companyscore/shared-types";

// --------------------------------------------------------------
// PROPS
// --------------------------------------------------------------

interface ReportCardProps {
  report:     CompanyReport;
  className?: string;
  /** Show the full score breakdown bars */
  showBreakdown?: boolean;
}

// --------------------------------------------------------------
// SCORE COLOR
// --------------------------------------------------------------

function scoreColor(score: number | null): string {
  if (score === null)  return "#6b6b78";
  if (score >= 7.5)    return "#22c55e";
  if (score >= 5.0)    return "#f59e0b";
  if (score >= 3.0)    return "#f97316";
  return "#ef4444";
}

function scoreBg(score: number | null): string {
  if (score === null)  return "rgba(107,107,120,0.1)";
  if (score >= 7.5)    return "rgba(34,197,94,0.08)";
  if (score >= 5.0)    return "rgba(245,158,11,0.08)";
  if (score >= 3.0)    return "rgba(249,115,22,0.08)";
  return "rgba(239,68,68,0.08)";
}

// --------------------------------------------------------------
// LEGITIMACY BADGE CONFIG
// --------------------------------------------------------------

const LEGIT_CONFIG: Record<LegitimacyStatus, { label: string; color: string }> = {
  [LegitimacyStatus.VERIFIED]:    { label: "✓ Registered",   color: "#22c55e" },
  [LegitimacyStatus.UNVERIFIED]:  { label: "⚠ Unverified",   color: "#f59e0b" },
  [LegitimacyStatus.LIKELY_FAKE]: { label: "✕ Likely Fake",  color: "#ef4444" },
};

// --------------------------------------------------------------
// COMPONENT
// --------------------------------------------------------------

export function ReportCard({
  report,
  className     = "",
  showBreakdown = false,
}: ReportCardProps) {
  const { company, finalScore, legitimacyStatus, redFlags, greenFlags,
          scoreBreakdown, sources, createdAt } = report;

  const legit     = legitimacyStatus
    ? LEGIT_CONFIG[legitimacyStatus]
    : null;

  const topRedFlag = redFlags.find(
    (f) => f.severity === FlagSeverity.CRITICAL || f.severity === FlagSeverity.HIGH
  ) ?? redFlags[0] ?? null;

  const timeAgo = formatTimeAgo(createdAt);

  return (
    <>
      <style>{STYLES}</style>

      <Link href={`/report/${report.id}`} className={`rc-card ${className}`}>
        {/* Header */}
        <div className="rc-header">
          <div className="rc-company-info">
            <p className="rc-name">{company.name}</p>
            <p className="rc-meta">
              {[company.industry, company.headquarters, company.size]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>

          {/* Score pill */}
          <div
            className="rc-score"
            style={{
              color:      scoreColor(finalScore),
              background: scoreBg(finalScore),
              borderColor: scoreColor(finalScore) + "30",
            }}
          >
            {finalScore !== null ? finalScore.toFixed(1) : "—"}
            <span className="rc-score-denom">/10</span>
          </div>
        </div>

        {/* Legitimacy + flags summary */}
        <div className="rc-badges">
          {legit && (
            <span
              className="rc-badge"
              style={{ color: legit.color, borderColor: legit.color + "30" }}
            >
              {legit.label}
            </span>
          )}
          {redFlags.length > 0 && (
            <span className="rc-badge rc-badge--red">
              🚩 {redFlags.length} red {redFlags.length === 1 ? "flag" : "flags"}
            </span>
          )}
          {greenFlags.length > 0 && (
            <span className="rc-badge rc-badge--green">
              ✓ {greenFlags.length} green
            </span>
          )}
        </div>

        {/* Top red flag preview */}
        {topRedFlag && (
          <p className="rc-top-flag">
            <span className="rc-flag-dot" />
            {topRedFlag.label}
          </p>
        )}

        {/* Score breakdown bars — optional */}
        {showBreakdown && scoreBreakdown && (
          <div className="rc-bars">
            {(Object.entries(scoreBreakdown) as [string, { rawScore: number }][]).map(
              ([key, sub]) => (
                <div key={key} className="rc-bar-row">
                  <span className="rc-bar-label">{formatDimensionKey(key)}</span>
                  <div className="rc-bar-track">
                    <div
                      className="rc-bar-fill"
                      style={{
                        width:      `${sub.rawScore * 10}%`,
                        background: scoreColor(sub.rawScore),
                      }}
                    />
                  </div>
                  <span className="rc-bar-val" style={{ color: scoreColor(sub.rawScore) }}>
                    {sub.rawScore.toFixed(1)}
                  </span>
                </div>
              )
            )}
          </div>
        )}

        {/* Footer */}
        <div className="rc-footer">
          <span className="rc-sources">
            {sources.length} source{sources.length !== 1 ? "s" : ""}
          </span>
          <span className="rc-time">{timeAgo}</span>
          <span className="rc-cta">View report →</span>
        </div>
      </Link>
    </>
  );
}

// --------------------------------------------------------------
// SKELETON
// --------------------------------------------------------------

export function ReportCardSkeleton({ className = "" }: { className?: string }) {
  return (
    <>
      <style>{STYLES}</style>
      <div className={`rc-card rc-card--skeleton ${className}`}>
        <div className="rc-header">
          <div style={{ flex: 1 }}>
            <div className="rc-skel" style={{ height: 16, width: "60%", marginBottom: 8 }} />
            <div className="rc-skel" style={{ height: 12, width: "40%" }} />
          </div>
          <div className="rc-skel" style={{ width: 52, height: 52, borderRadius: 6 }} />
        </div>
        <div style={{ display: "flex", gap: 8, margin: "14px 0" }}>
          <div className="rc-skel" style={{ height: 22, width: 90, borderRadius: 3 }} />
          <div className="rc-skel" style={{ height: 22, width: 70, borderRadius: 3 }} />
        </div>
        <div className="rc-skel" style={{ height: 12, width: "80%", marginBottom: 16 }} />
        <div className="rc-footer">
          <div className="rc-skel" style={{ height: 11, width: 60 }} />
          <div className="rc-skel" style={{ height: 11, width: 50 }} />
        </div>
      </div>
    </>
  );
}

// --------------------------------------------------------------
// HELPERS
// --------------------------------------------------------------

function formatTimeAgo(isoDate: string): string {
  const diff = Date.now() - new Date(isoDate).getTime();
  const mins  = Math.floor(diff / 60_000);
  const hours = Math.floor(diff / 3_600_000);
  const days  = Math.floor(diff / 86_400_000);
  if (mins < 1)    return "just now";
  if (mins < 60)   return `${mins}m ago`;
  if (hours < 24)  return `${hours}h ago`;
  if (days < 7)    return `${days}d ago`;
  return new Date(isoDate).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function formatDimensionKey(key: string): string {
  return key
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (s) => s.toUpperCase())
    .trim()
    .slice(0, 10);
}

// --------------------------------------------------------------
// STYLES
// --------------------------------------------------------------

const STYLES = `
  .rc-card {
    display: block;
    background: #111113;
    border: 1px solid #1f1f23;
    border-radius: 6px;
    padding: 20px;
    text-decoration: none;
    color: inherit;
    transition: border-color 0.15s, background 0.15s, transform 0.1s;
    cursor: pointer;
  }
  .rc-card:hover {
    border-color: #2a2a2f;
    background: #141416;
    transform: translateY(-1px);
  }
  .rc-card--skeleton { pointer-events: none; }

  .rc-header {
    display: flex; align-items: flex-start;
    justify-content: space-between; gap: 12px;
    margin-bottom: 14px;
  }

  .rc-company-info { flex: 1; min-width: 0; }

  .rc-name {
    font-size: 16px; font-weight: 500; color: #e8e8ea;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }

  .rc-meta {
    font-family: 'IBM Plex Mono', monospace;
    font-size: 11px; color: #6b6b78; margin-top: 4px;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }

  .rc-score {
    display: flex; align-items: baseline; gap: 2px;
    font-family: 'Playfair Display', serif;
    font-size: 22px; font-weight: 700;
    padding: 8px 12px; border-radius: 6px;
    border: 1px solid; flex-shrink: 0;
    line-height: 1;
  }
  .rc-score-denom { font-size: 12px; opacity: 0.6; font-family: 'IBM Plex Mono', monospace; }

  .rc-badges {
    display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px;
  }

  .rc-badge {
    font-family: 'IBM Plex Mono', monospace;
    font-size: 10px; letter-spacing: 0.06em;
    padding: 3px 8px; border-radius: 3px;
    border: 1px solid rgba(107,107,120,0.3);
    color: #6b6b78;
  }
  .rc-badge--red   { color: #ef4444; border-color: rgba(239,68,68,0.25); background: rgba(239,68,68,0.06); }
  .rc-badge--green { color: #22c55e; border-color: rgba(34,197,94,0.25);  background: rgba(34,197,94,0.06);  }

  .rc-top-flag {
    font-size: 12px; color: #9a9aa5;
    display: flex; align-items: center; gap: 8px;
    margin-bottom: 14px; line-height: 1.4;
  }
  .rc-flag-dot {
    width: 6px; height: 6px; border-radius: 50%;
    background: #ef4444; flex-shrink: 0;
  }

  /* Breakdown bars */
  .rc-bars { display: flex; flex-direction: column; gap: 7px; margin-bottom: 14px; }
  .rc-bar-row { display: grid; grid-template-columns: 70px 1fr 28px; gap: 8px; align-items: center; }
  .rc-bar-label { font-family: 'IBM Plex Mono', monospace; font-size: 10px; color: #6b6b78; text-align: right; }
  .rc-bar-track { height: 4px; background: rgba(255,255,255,0.06); border-radius: 100px; overflow: hidden; }
  .rc-bar-fill  { height: 100%; border-radius: 100px; transition: width 0.8s ease; }
  .rc-bar-val   { font-family: 'IBM Plex Mono', monospace; font-size: 10px; }

  .rc-footer {
    display: flex; align-items: center; gap: 12px;
    border-top: 1px solid #1f1f23; padding-top: 12px;
    font-family: 'IBM Plex Mono', monospace; font-size: 11px;
    color: #6b6b78;
  }
  .rc-cta { margin-left: auto; color: #e8c547; }

  /* Skeleton shimmer */
  .rc-skel {
    border-radius: 3px;
    background: linear-gradient(90deg, #1f1f23 25%, #2a2a2f 50%, #1f1f23 75%);
    background-size: 200% 100%;
    animation: rc-shimmer 1.4s ease infinite;
  }
  @keyframes rc-shimmer {
    from { background-position: 200% 0; }
    to   { background-position: -200% 0; }
  }
`;