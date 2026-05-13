"use client";

// ==============================================================
// CompanyScore — SourceBadges Component
// apps/web/components/SourceBadges.tsx
//
// Renders the row of source pills at the bottom of a report.
// Each pill shows: source name, data point count, and optionally
// links to the source URL. Hovering reveals the full source name.
// Also exports a <DataPointCounter /> for the total count.
// ==============================================================

import type { SourceSummary } from "@companyscore/shared-types";
import { DataSource } from "@companyscore/shared-types";

// --------------------------------------------------------------
// SOURCE DISPLAY CONFIG
// --------------------------------------------------------------

const SOURCE_CONFIG: Record<DataSource, { label: string; icon: string; color: string }> = {
  [DataSource.REDDIT]:           { label: "Reddit",           icon: "R", color: "#ff4500" },
  [DataSource.GLASSDOOR]:        { label: "Glassdoor",        icon: "G", color: "#0caa41" },
  [DataSource.QUORA]:            { label: "Quora",            icon: "Q", color: "#b92b27" },
  [DataSource.LINKEDIN]:         { label: "LinkedIn",         icon: "Li", color: "#0a66c2" },
  [DataSource.GOOGLE_NEWS]:      { label: "Google News",      icon: "GN", color: "#4285f4" },
  [DataSource.TRUSTPILOT]:       { label: "Trustpilot",       icon: "T", color: "#00b67a" },
  [DataSource.AMBITIONBOX]:      { label: "AmbitionBox",      icon: "AB", color: "#ff6b00" },
  [DataSource.MCA]:              { label: "MCA India",        icon: "M", color: "#e8c547" },
  [DataSource.COMPANIES_HOUSE]:  { label: "Companies House",  icon: "CH", color: "#e8c547" },
  [DataSource.SEC_EDGAR]:        { label: "SEC Edgar",        icon: "SE", color: "#e8c547" },
  [DataSource.LAYOFFS_FYI]:      { label: "Layoffs.fyi",      icon: "LF", color: "#ef4444" },
  [DataSource.TRACXN]:           { label: "Tracxn",           icon: "Tx", color: "#6366f1" },
  [DataSource.CRUNCHBASE]:       { label: "Crunchbase",       icon: "CB", color: "#146aff" },
  [DataSource.INDEED]:           { label: "Indeed",           icon: "In", color: "#2164f3" },
  [DataSource.NAUKRI]:           { label: "Naukri",           icon: "Na", color: "#ff7555" },
};

// --------------------------------------------------------------
// PROPS
// --------------------------------------------------------------

interface SourceBadgesProps {
  sources:    SourceSummary[];
  /** Show data point counts on each pill */
  showCounts?: boolean;
  /** Show "Last updated" timestamp */
  showTime?:   boolean;
  className?:  string;
}

// --------------------------------------------------------------
// MAIN COMPONENT
// --------------------------------------------------------------

export function SourceBadges({
  sources,
  showCounts = true,
  showTime   = true,
  className  = "",
}: SourceBadgesProps) {
  if (sources.length === 0) return null;

  // Most recently fetched
  const latestFetch = sources.reduce((latest, s) =>
    new Date(s.fetchedAt) > new Date(latest) ? s.fetchedAt : latest,
    sources[0].fetchedAt
  );

  const timeStr = new Date(latestFetch).toLocaleString("en-IN", {
    day:    "numeric",
    month:  "short",
    year:   "numeric",
    hour:   "2-digit",
    minute: "2-digit",
    hour12: true,
  });

  return (
    <>
      <style>{STYLES}</style>

      <div className={`sb-root ${className}`}>
        <div className="sb-pills">
          {sources.map((source) => (
            <SourcePill key={source.source} source={source} showCounts={showCounts} />
          ))}
        </div>

        {showTime && (
          <p className="sb-time">Last updated: {timeStr} IST</p>
        )}
      </div>
    </>
  );
}

// --------------------------------------------------------------
// SINGLE SOURCE PILL
// --------------------------------------------------------------

function SourcePill({
  source,
  showCounts,
}: {
  source:     SourceSummary;
  showCounts: boolean;
}) {
  const config = SOURCE_CONFIG[source.source] ?? {
    label: source.source, icon: "?", color: "#6b6b78",
  };

  const pill = (
    <span
      className="sb-pill"
      title={`${config.label} — ${source.dataPoints} data points${source.cached ? " (cached)" : ""}`}
      style={{ "--dot-color": config.color } as React.CSSProperties}
    >
      <span className="sb-dot" style={{ background: config.color }} />
      <span className="sb-pill-label">{config.label}</span>
      {showCounts && source.dataPoints > 0 && (
        <span className="sb-count">{source.dataPoints}</span>
      )}
      {source.cached && <span className="sb-cached">cached</span>}
    </span>
  );

  // Wrap in anchor if URL is present
  if (source.sourceUrl) {
    return (
      <a
        href={source.sourceUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="sb-pill-link"
      >
        {pill}
      </a>
    );
  }

  return pill;
}

// --------------------------------------------------------------
// DATA POINT COUNTER — standalone component for report header
// --------------------------------------------------------------

interface DataPointCounterProps {
  sources:    SourceSummary[];
  className?: string;
}

export function DataPointCounter({ sources, className = "" }: DataPointCounterProps) {
  const total = sources.reduce((sum, s) => sum + s.dataPoints, 0);

  return (
    <>
      <style>{STYLES}</style>
      <span className={`dpc-root ${className}`}>
        <span className="dpc-num">{total.toLocaleString()}</span>
        <span className="dpc-label">data points</span>
      </span>
    </>
  );
}

// --------------------------------------------------------------
// SOURCE LEGEND — shows all available sources with icons
// Used in "How it works" section
// --------------------------------------------------------------

export function SourceLegend({ className = "" }: { className?: string }) {
  const sources = Object.entries(SOURCE_CONFIG) as [DataSource, typeof SOURCE_CONFIG[DataSource]][];

  return (
    <>
      <style>{STYLES}</style>
      <div className={`sl-root ${className}`}>
        {sources.map(([key, cfg]) => (
          <span key={key} className="sl-item">
            <span className="sl-dot" style={{ background: cfg.color }} />
            {cfg.label}
          </span>
        ))}
      </div>
    </>
  );
}

// --------------------------------------------------------------
// STYLES
// --------------------------------------------------------------

const STYLES = `
  /* ── SourceBadges ── */
  .sb-root { display: flex; flex-direction: column; gap: 10px; }

  .sb-pills { display: flex; flex-wrap: wrap; gap: 6px; }

  .sb-pill {
    display: inline-flex; align-items: center; gap: 6px;
    background: #111113;
    border: 1px solid #1f1f23;
    border-radius: 4px;
    padding: 5px 10px;
    font-family: 'IBM Plex Mono', monospace;
    font-size: 11px; color: #9a9aa5;
    transition: border-color 0.15s, color 0.15s;
    cursor: default;
  }

  .sb-pill-link { text-decoration: none; }
  .sb-pill-link .sb-pill:hover {
    border-color: var(--dot-color, #e8c547);
    color: #e8e8ea;
    cursor: pointer;
  }

  .sb-dot {
    width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0;
  }

  .sb-pill-label { white-space: nowrap; }

  .sb-count {
    font-size: 10px; color: #6b6b78;
    background: rgba(255,255,255,0.05);
    padding: 1px 5px; border-radius: 3px;
  }

  .sb-cached {
    font-size: 9px; color: #6b6b78;
    border: 1px solid #2a2a2f; border-radius: 2px;
    padding: 1px 4px; letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .sb-time {
    font-family: 'IBM Plex Mono', monospace;
    font-size: 11px; color: #6b6b78;
  }

  /* ── DataPointCounter ── */
  .dpc-root {
    display: inline-flex; align-items: baseline; gap: 5px;
  }
  .dpc-num {
    font-family: 'Playfair Display', serif;
    font-size: 22px; font-weight: 700; color: #e8c547;
    line-height: 1;
  }
  .dpc-label {
    font-family: 'IBM Plex Mono', monospace;
    font-size: 11px; color: #6b6b78; letter-spacing: 0.08em;
  }

  /* ── SourceLegend ── */
  .sl-root {
    display: flex; flex-wrap: wrap; gap: 12px;
  }
  .sl-item {
    display: flex; align-items: center; gap: 6px;
    font-family: 'IBM Plex Mono', monospace;
    font-size: 11px; color: #6b6b78;
  }
  .sl-dot {
    width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0;
  }
`;