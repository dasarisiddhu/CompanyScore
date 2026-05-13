// =============================================================================
// apps/web/app/api/report/[id]/pdf/route.ts
//
// GET /api/report/:id/pdf
// Builds a PDF from the completed report payload. This avoids printing the
// client-side loading screen when the public report page is still hydrating.
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "redis";
import { Pool } from "pg";
import { chromium } from "playwright";
import {
  type CompanyReport,
  type Flag,
  type GreenSignalFlag,
  type RedSignalFlag,
  type SourceSummary,
  type SubScore,
  ReportStatus,
} from "@companyscore/shared-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CACHE_PREFIX = process.env.REDIS_KEY_PREFIX ?? "cs:";
const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let pg: Pool | null = null;

function getPg() {
  if (!pg) pg = new Pool({ connectionString: process.env.DATABASE_URL });
  return pg;
}

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const { id } = params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid report ID format." }, { status: 400 });
  }

  const report = await getCompletedReport(id);
  if (!report) {
    return NextResponse.json(
      { error: "Report is still being generated. Try the PDF again once analysis is complete." },
      { status: 409, headers: { "Cache-Control": "no-store" } }
    );
  }

  const browser = await chromium.launch({
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  try {
    const page = await browser.newPage({ viewport: { width: 1240, height: 1754 } });
    await page.setContent(renderReportHtml(report), { waitUntil: "load" });
    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: { top: "14mm", right: "12mm", bottom: "14mm", left: "12mm" },
    });

    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="companyscore-${slug(report.company.name)}-${id.slice(0, 8)}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } finally {
    await browser.close();
  }
}

async function getCompletedReport(id: string): Promise<CompanyReport | null> {
  try {
    const r = createClient({ url: REDIS_URL });
    await r.connect();
    const raw = await r.get(`${CACHE_PREFIX}report:${id}`);
    await r.disconnect();
    if (raw) {
      const report = JSON.parse(raw) as CompanyReport;
      return report.status === ReportStatus.COMPLETED ? report : null;
    }
  } catch {
    // Fall through to Postgres.
  }

  try {
    const { rows } = await getPg().query<{ data: CompanyReport }>(
      `SELECT data FROM reports WHERE id = $1 AND status = 'completed' LIMIT 1`,
      [id]
    );
    return rows[0]?.data ?? null;
  } catch {
    return null;
  }
}

function renderReportHtml(report: CompanyReport): string {
  const breakdown = Object.entries(report.scoreBreakdown) as Array<[string, SubScore]>;

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(report.company.name)} CompanyScore Report</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: #f6f7f9;
      color: #14151a;
      font-family: Inter, Arial, sans-serif;
      line-height: 1.45;
    }
    .page { padding: 28px; }
    .header {
      border-bottom: 3px solid #14151a;
      padding-bottom: 18px;
      margin-bottom: 22px;
      display: flex;
      justify-content: space-between;
      gap: 24px;
    }
    h1 { margin: 0 0 8px; font-size: 34px; line-height: 1.05; }
    h2 { margin: 0 0 10px; font-size: 15px; letter-spacing: .08em; text-transform: uppercase; }
    h3 { margin: 0 0 4px; font-size: 13px; }
    .muted { color: #626977; font-size: 11px; }
    .score {
      min-width: 132px;
      text-align: center;
      border: 2px solid #14151a;
      padding: 12px;
      background: #fff;
    }
    .score strong { display: block; font-size: 38px; line-height: 1; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    .section {
      background: #fff;
      border: 1px solid #d9dee7;
      border-radius: 8px;
      padding: 16px;
      margin-bottom: 14px;
      break-inside: avoid;
    }
    .flag, .signal, .source, .sample {
      border-left: 4px solid #aeb6c4;
      padding: 8px 10px;
      margin: 8px 0;
      background: #f9fafb;
      border-radius: 4px;
    }
    .flag { border-left-color: #df3b3b; }
    .signal { border-left-color: #20a464; }
    .bar { height: 7px; background: #e7ebf1; border-radius: 99px; overflow: hidden; margin-top: 6px; }
    .bar span { display: block; height: 100%; background: #14151a; }
    .smallcaps { font-size: 10px; letter-spacing: .08em; text-transform: uppercase; color: #626977; }
    ul { margin: 8px 0 0 18px; padding: 0; }
    li { margin: 3px 0; }
    a { color: #1a5fb4; text-decoration: none; }
    @page { size: A4; }
  </style>
</head>
<body>
  <main class="page">
    <section class="header">
      <div>
        <div class="smallcaps">CompanyScore Report</div>
        <h1>${escapeHtml(report.company.name)}</h1>
        <div class="muted">
          ${escapeHtml(report.company.industry ?? "Industry unknown")} |
          ${escapeHtml(report.company.region)} |
          Generated ${formatDate(report.createdAt)}
        </div>
      </div>
      <div class="score">
        <span class="smallcaps">Final Score</span>
        <strong>${formatScore(report.finalScore)}</strong>
        <span class="muted">out of 10</span>
      </div>
    </section>

    <section class="section">
      <h2>Apply Verdict</h2>
      <h3>${escapeHtml(report.applyVerdict ?? "CAUTION")}</h3>
      ${renderList("Reasons", report.applyReasons ?? [])}
      ${renderList("Warnings", report.applyWarnings ?? [])}
    </section>

    <section class="section">
      <h2>AI Verdict</h2>
      <p>${escapeHtml(report.aiVerdict)}</p>
    </section>

    <div class="grid">
      <section class="section">
        <h2>Green Signals</h2>
        ${renderGreenSignals(report.signalGreenFlags ?? [], report.greenFlags ?? [])}
      </section>
      <section class="section">
        <h2>Red Flags</h2>
        ${renderRedSignals(report.signalRedFlags ?? [], report.redFlags ?? [])}
      </section>
    </div>

    <section class="section">
      <h2>Score Breakdown</h2>
      ${breakdown.map(([key, sub]) => renderSubScore(key, sub)).join("")}
    </section>

    <section class="section">
      <h2>Open Roles</h2>
      ${renderOpenRoles(report)}
    </section>

    <section class="section">
      <h2>Agent Research Summary</h2>
      ${renderAgentSummaries(report)}
    </section>

    <section class="section">
      <h2>Sources</h2>
      ${renderSources(report.sources ?? [])}
    </section>

    <section class="section">
      <h2>Raw Samples</h2>
      ${renderRawSamples(report)}
    </section>

    <p class="muted">
      Report ID: ${escapeHtml(report.id)}. This report is generated automatically from public data sources and AI analysis.
      It is not financial, legal, or employment advice.
    </p>
  </main>
</body>
</html>`;
}

function renderGreenSignals(signals: GreenSignalFlag[], flags: Flag[]): string {
  const items = [
    ...signals.map((signal) =>
      `<div class="signal"><strong>${escapeHtml(signal.label)}</strong><br/><span class="muted">Bonus +${signal.bonus.toFixed(1)}</span></div>`
    ),
    ...flags.map((flag) =>
      `<div class="signal"><strong>${escapeHtml(flag.label)}</strong><br/>${escapeHtml(flag.detail)}</div>`
    ),
  ];
  return items.length ? items.join("") : `<p class="muted">No strong positive signals detected in available data.</p>`;
}

function renderRedSignals(signals: RedSignalFlag[], flags: Flag[]): string {
  const items = [
    ...signals.map((signal) =>
      `<div class="flag"><strong>${escapeHtml(signal.label)}</strong><br/><span class="muted">Deduction -${signal.deduction.toFixed(1)}</span></div>`
    ),
    ...flags.map((flag) =>
      `<div class="flag"><strong>${escapeHtml(flag.label)}</strong><br/>${escapeHtml(flag.detail)}</div>`
    ),
  ];
  return items.length ? items.join("") : `<p class="muted">No major red flags detected based on available data.</p>`;
}

function renderSubScore(key: string, sub: SubScore): string {
  const pct = Math.max(0, Math.min(100, (Number(sub.rawScore) / 10) * 100));
  return `<div style="margin-bottom:10px">
    <strong>${escapeHtml(labelize(key))}: ${Number(sub.rawScore).toFixed(1)}</strong>
    <div class="bar"><span style="width:${pct}%"></span></div>
    <div class="muted">${escapeHtml(sub.rationale)}</div>
  </div>`;
}

function renderOpenRoles(report: CompanyReport): string {
  const roles = report.openRoles;
  if (!roles) return `<p class="muted">Open-role data was not available.</p>`;
  return `<p><strong>${roles.total}</strong> public open roles found from ${escapeHtml(roles.source)}.</p>
    <ul>
      <li>Technical: ${roles.technical.count} (${escapeHtml(roles.technical.topTitles.join(", ") || "no titles")})</li>
      <li>Non-technical: ${roles.nonTechnical.count} (${escapeHtml(roles.nonTechnical.topTitles.join(", ") || "no titles")})</li>
      <li>Design: ${roles.design.count} (${escapeHtml(roles.design.topTitles.join(", ") || "no titles")})</li>
    </ul>
    <p class="muted">Jobs page: ${roles.jobsPageUrl ? `<a href="${escapeAttr(roles.jobsPageUrl)}">${escapeHtml(roles.jobsPageUrl)}</a>` : "N/A"}</p>`;
}

function renderAgentSummaries(report: CompanyReport): string {
  const agents = report.agentResults;
  const rows = [
    ["Gov / Legitimacy", agents.gov?.summary, agents.gov?.sourcesChecked],
    ["Web Sentiment", agents.web?.summary, agents.web?.sourcesChecked],
    ["Social Signals", agents.social?.summary, agents.social?.sourcesChecked],
    ["Hiring Health", agents.hiring?.summary, agents.hiring?.sourcesChecked],
    ["Layoff Risk", agents.layoff?.summary, agents.layoff?.sourcesChecked],
  ] as Array<[string, string | undefined, number | undefined]>;

  return rows.map(([name, summary, count]) =>
    `<div class="sample"><strong>${escapeHtml(name)}</strong><br/>${escapeHtml(summary ?? "Completed.")}
    <div class="muted">${count ?? 0} sources checked</div></div>`
  ).join("");
}

function renderSources(sources: SourceSummary[]): string {
  if (!sources.length) return `<p class="muted">No source metadata was attached to this report.</p>`;
  return sources.map((source) =>
    `<div class="source"><strong>${escapeHtml(source.source.replace(/_/g, " "))}</strong>
    <span class="muted"> - ${source.dataPoints} data points</span></div>`
  ).join("");
}

function renderRawSamples(report: CompanyReport): string {
  const samples = (report.rawSamples ?? []).slice(0, 12);
  if (!samples.length) return `<p class="muted">No raw samples were attached to this report.</p>`;
  return samples.map((sample) =>
    `<div class="sample"><span class="smallcaps">${escapeHtml(sample.source)}</span><br/>
    ${escapeHtml(sample.excerpt)}
    ${sample.url ? `<div><a href="${escapeAttr(sample.url)}">${escapeHtml(sample.url)}</a></div>` : ""}</div>`
  ).join("");
}

function renderList(label: string, values: string[]): string {
  if (!values.length) return "";
  return `<div><span class="smallcaps">${escapeHtml(label)}</span><ul>${values
    .map((value) => `<li>${escapeHtml(value)}</li>`)
    .join("")}</ul></div>`;
}

function formatScore(score: number | null): string {
  return score == null ? "N/A" : score.toFixed(1);
}

function formatDate(value: string): string {
  const date = new Date(value);
  return isNaN(date.getTime()) ? "unknown date" : date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function labelize(value: string): string {
  return value.replace(/([A-Z])/g, " $1").replace(/^./, (char) => char.toUpperCase());
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 60) || "report";
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeAttr(value: unknown): string {
  return escapeHtml(value);
}
