"use client";

// ==============================================================
// CompanyScore — FlagList Component
// apps/web/components/FlagList.tsx
//
// Renders red flags and green flags from a CompanyReport.
// Each flag card shows: severity badge, label, detail, source,
// event date, and a link if sourceUrl is present.
// ==============================================================

import type { Flag } from "@companyscore/shared-types";
import { FlagSeverity } from "@companyscore/shared-types";

// --------------------------------------------------------------
// PROPS
// --------------------------------------------------------------

interface FlagListProps {
  flags:     Flag[];
  variant:   "red" | "green";
  /** Collapse to N flags with a "show more" toggle */
  maxVisible?: number;
  className?:  string;
}

// --------------------------------------------------------------
// SEVERITY CONFIG
// --------------------------------------------------------------

const SEVERITY_CONFIG: Record<FlagSeverity, { label: string; color: string }> = {
  [FlagSeverity.CRITICAL]: { label: "CRITICAL", color: "#ef4444" },
  [FlagSeverity.HIGH]:     { label: "HIGH",     color: "#f97316" },
  [FlagSeverity.MEDIUM]:   { label: "MEDIUM",   color: "#f59e0b" },
  [FlagSeverity.LOW]:      { label: "LOW",       color: "#6b6b78" },
};

// --------------------------------------------------------------
// COMPONENT
// --------------------------------------------------------------

import { useState } from "react";

export function FlagList({
  flags,
  variant,
  maxVisible = 5,
  className  = "",
}: FlagListProps) {
  const [expanded, setExpanded] = useState(false);

  if (flags.length === 0) return null;

  const visible     = expanded ? flags : flags.slice(0, maxVisible);
  const hasMore     = flags.length > maxVisible;
  const isRed       = variant === "red";
  const accentColor = isRed ? "#ef4444" : "#22c55e";
  const bgColor     = isRed ? "rgba(239,68,68,0.05)" : "rgba(34,197,94,0.05)";
  const borderColor = isRed ? "rgba(239,68,68,0.15)" : "rgba(34,197,94,0.15)";

  return (
    <>
      <style>{STYLES}</style>

      <div className={`fl-root ${className}`}>
        {visible.map((flag) => (
          <FlagCard
            key={flag.id}
            flag={flag}
            isRed={isRed}
            accentColor={accentColor}
            bgColor={bgColor}
            borderColor={borderColor}
          />
        ))}

        {hasMore && (
          <button
            className="fl-toggle"
            onClick={() => setExpanded((e) => !e)}
            type="button"
          >
            {expanded
              ? "Show less ↑"
              : `Show ${flags.length - maxVisible} more ${isRed ? "red flags" : "green signals"} ↓`}
          </button>
        )}
      </div>
    </>
  );
}

// --------------------------------------------------------------
// FLAG CARD
// --------------------------------------------------------------

interface FlagCardProps {
  flag:        Flag;
  isRed:       boolean;
  accentColor: string;
  bgColor:     string;
  borderColor: string;
}

function FlagCard({ flag, isRed, accentColor, bgColor, borderColor }: FlagCardProps) {
  const severity = SEVERITY_CONFIG[flag.severity] ?? SEVERITY_CONFIG[FlagSeverity.MEDIUM];
  const dateStr  = flag.eventDate
    ? new Date(flag.eventDate).toLocaleDateString("en-IN", {
        day: "numeric", month: "short", year: "numeric",
      })
    : null;

  return (
    <div
      className="fl-card"
      style={{
        background:   bgColor,
        borderColor,
        borderLeftColor: accentColor,
      }}
    >
      {/* Header row */}
      <div className="fl-header">
        <div className="fl-label-row">
          {/* Hard rule icon */}
          {flag.triggeredHardRule && (
            <span className="fl-hard-rule" title="Triggered a hard scoring rule">
              ⚡
            </span>
          )}

          <span className="fl-label">{flag.label}</span>

          {/* Severity badge — red flags only */}
          {isRed && (
            <span
              className="fl-severity"
              style={{ color: severity.color, borderColor: severity.color + "40" }}
            >
              {severity.label}
            </span>
          )}
        </div>

        {/* Date */}
        {dateStr && (
          <span className="fl-date">{dateStr}</span>
        )}
      </div>

      {/* Detail */}
      <p className="fl-detail">{flag.detail}</p>

      {/* Reference Quote */}
      {flag.referenceQuote && (
        <blockquote className="fl-quote">
          &quot;{flag.referenceQuote}&quot;
        </blockquote>
      )}

      {/* Footer — source + link */}
      <div className="fl-footer">
        <span className="fl-source">{flag.source.replace(/_/g, " ")}</span>

        {flag.sourceUrl && (
          <a
            href={flag.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="fl-link"
          >
            View source ↗
          </a>
        )}
      </div>
    </div>
  );
}

// --------------------------------------------------------------
// SKELETON
// --------------------------------------------------------------

export function FlagListSkeleton({ count = 3 }: { count?: number }) {
  return (
    <>
      <style>{STYLES}</style>
      <div className="fl-root">
        {Array.from({ length: count }).map((_, i) => (
          <div key={i} className="fl-card fl-card--skeleton">
            <div className="fl-skel fl-skel--label" />
            <div className="fl-skel fl-skel--detail" />
            <div className="fl-skel fl-skel--source" />
          </div>
        ))}
      </div>
    </>
  );
}

// --------------------------------------------------------------
// STYLES
// --------------------------------------------------------------

const STYLES = `
  .fl-root { display: flex; flex-direction: column; gap: 10px; }

  .fl-card {
    border: 1px solid;
    border-left: 3px solid;
    border-radius: 4px;
    padding: 16px 18px;
    transition: opacity 0.15s;
  }

  .fl-header {
    display: flex; align-items: flex-start;
    justify-content: space-between; gap: 12px;
    margin-bottom: 8px;
  }

  .fl-label-row {
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  }

  .fl-hard-rule {
    font-size: 12px;
    title: "Triggered a hard scoring rule";
  }

  .fl-label {
    font-size: 14px; font-weight: 500;
    color: #e8e8ea; line-height: 1.3;
  }

  .fl-severity {
    font-family: 'IBM Plex Mono', monospace;
    font-size: 9px; font-weight: 500;
    letter-spacing: 0.12em;
    padding: 2px 7px;
    border: 1px solid; border-radius: 2px;
    flex-shrink: 0;
  }

  .fl-date {
    font-family: 'IBM Plex Mono', monospace;
    font-size: 11px; color: #6b6b78;
    white-space: nowrap; flex-shrink: 0;
  }

  .fl-detail {
    font-size: 13px; line-height: 1.6;
    color: #9a9aa5; margin-bottom: 12px;
  }

  .fl-quote {
    font-family: 'IBM Plex Serif', serif;
    font-size: 13px; font-style: italic; line-height: 1.5;
    color: #b5b5c3;
    background: rgba(0,0,0,0.2);
    padding: 10px 14px;
    margin: 0 0 16px 0;
    border-left: 2px solid;
    border-radius: 0 4px 4px 0;
  }

  .fl-footer {
    display: flex; align-items: center;
    justify-content: space-between; gap: 8px;
  }

  .fl-source {
    font-family: 'IBM Plex Mono', monospace;
    font-size: 10px; color: #6b6b78;
    letter-spacing: 0.08em; text-transform: uppercase;
  }

  .fl-link {
    font-family: 'IBM Plex Mono', monospace;
    font-size: 11px; color: #e8c547;
    text-decoration: none;
    transition: opacity 0.15s;
  }
  .fl-link:hover { opacity: 0.75; }

  .fl-toggle {
    background: none; border: 1px solid #2a2a2f;
    border-radius: 3px;
    font-family: 'IBM Plex Mono', monospace;
    font-size: 11px; color: #6b6b78;
    padding: 8px 16px; cursor: pointer;
    width: 100%; text-align: center;
    transition: border-color 0.15s, color 0.15s;
  }
  .fl-toggle:hover { border-color: #e8c547; color: #e8c547; }

  /* Skeleton */
  .fl-card--skeleton { background: #111113; border-color: #1f1f23; border-left-color: #2a2a2f; }
  .fl-skel {
    border-radius: 3px;
    background: linear-gradient(90deg, #1f1f23 25%, #2a2a2f 50%, #1f1f23 75%);
    background-size: 200% 100%;
    animation: fl-shimmer 1.4s ease infinite;
  }
  .fl-skel--label  { height: 14px; width: 55%; margin-bottom: 10px; }
  .fl-skel--detail { height: 12px; width: 100%; margin-bottom: 6px; }
  .fl-skel--source { height: 10px; width: 25%; margin-top: 12px; }
  @keyframes fl-shimmer {
    from { background-position: 200% 0; }
    to   { background-position: -200% 0; }
  }
`;
