// =============================================================================
// apps/web/app/api/report/[id]/stream/route.ts
//
// GET /api/report/:id/stream
//
// Server-Sent Events — streams live agent progress to the browser.
//
// Flow:
//   1. Validate report ID
//   2. If report already complete in Redis/DB → emit report:ready + close
//   3. Subscribe to Redis pub/sub channel for this reportId
//   4. Forward every SSEEvent published by the orchestrator to the browser
//   5. On timeout (50s) or client disconnect → unsubscribe + cleanup
// =============================================================================

import { NextRequest } from "next/server";
import { createClient } from "redis";
import { Pool } from "pg";
import { CompanyReport, ReportStatus, SSEEvent, SSEEventType } from "@companyscore/shared-types";

// ─── Constants ────────────────────────────────────────────────────────────────

const CACHE_PREFIX  = process.env.REDIS_KEY_PREFIX  ?? "cs:";
const REDIS_URL     = process.env.REDIS_URL         ?? "redis://localhost:6379";
const STREAM_TIMEOUT_MS = 55_000; // close before Vercel's 60s edge timeout
const HEARTBEAT_MS      = 15_000; // keep-alive ping interval
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ─── Shared PG pool ───────────────────────────────────────────────────────────

let pg: Pool | null = null;
function getPg() {
  if (!pg) pg = new Pool({ connectionString: process.env.DATABASE_URL });
  return pg;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Encode an SSEEvent as a spec-compliant SSE message string */
function encodeSSE(event: SSEEvent): string {
  const data = JSON.stringify(event);
  return `data: ${data}\n\n`;
}

/** Encode a raw heartbeat comment (keeps connection alive, ignored by client) */
const HEARTBEAT = `: ping\n\n`;

/** Try to fetch a completed report from Redis then Postgres */
async function getCompletedReport(id: string): Promise<CompanyReport | null> {
  // Redis first
  try {
    const r   = createClient({ url: REDIS_URL });
    await r.connect();
    const raw = await r.get(`${CACHE_PREFIX}report:${id}`);
    await r.disconnect();
    if (raw) return JSON.parse(raw) as CompanyReport;
  } catch { /* fall through */ }

  // Postgres
  try {
    const { rows } = await getPg().query<{ data: CompanyReport }>(
      `SELECT data FROM reports
       WHERE id = $1 AND status = 'completed'
       LIMIT 1`,
      [id]
    );
    return rows[0]?.data ?? null;
  } catch {
    return null;
  }
}

// =============================================================================
// Route Handler
// =============================================================================

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const { id } = params;

  // ── Validate ───────────────────────────────────────────────────────────────
  if (!UUID_RE.test(id)) {
    return new Response("Invalid report ID.", { status: 400 });
  }

  // ── Build the SSE stream ───────────────────────────────────────────────────
  const stream = new ReadableStream({
    async start(controller) {
      const enc = new TextEncoder();

      // Convenience: push encoded SSE frame
      const push = (event: SSEEvent) => {
        try {
          controller.enqueue(enc.encode(encodeSSE(event)));
        } catch { /* controller already closed */ }
      };

      const pushRaw = (raw: string) => {
        try {
          controller.enqueue(enc.encode(raw));
        } catch { /* controller already closed */ }
      };

      const close = () => {
        try { controller.close(); } catch { /* already closed */ }
      };

      // ── 1. Already complete? ─────────────────────────────────────────────
      const existing = await getCompletedReport(id);
      if (existing) {
        push({
          type: SSEEventType.REPORT_READY,
          reportId: id,
          progress: 100,
          report: existing,
          data: { report: existing },
          timestamp: Date.now(),
        });
        close();
        return;
      }

      // ── 2. Subscribe to Redis pub/sub ────────────────────────────────────
      // Each report gets its own channel: "cs:stream:<reportId>"
      const channel = `${CACHE_PREFIX}stream:${id}`;
      let subscriber: ReturnType<typeof createClient> | null = null;
      let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
      let timeoutTimer:   ReturnType<typeof setTimeout>  | null = null;
      let done = false;

      const cleanup = async () => {
        if (done) return;
        done = true;
        if (heartbeatTimer) clearInterval(heartbeatTimer);
        if (timeoutTimer)   clearTimeout(timeoutTimer);
        try {
          await subscriber?.unsubscribe(channel);
          await subscriber?.disconnect();
        } catch { /* ignore */ }
        close();
      };

      // Abort when client disconnects
      req.signal.addEventListener("abort", () => { cleanup(); });

      try {
        subscriber = createClient({ url: REDIS_URL });
        await subscriber.connect();

        // ── 3. Heartbeat — keep the connection alive ──────────────────────
        heartbeatTimer = setInterval(() => {
          if (done) return;
          pushRaw(HEARTBEAT);
        }, HEARTBEAT_MS);

        // ── 4. Hard timeout — close before Vercel/nginx cuts us off ──────
        timeoutTimer = setTimeout(async () => {
          if (done) return;
          push({
            type: SSEEventType.PROGRESS,
            reportId: id,
            progress: 99,
            message: "Analysis is still running. Reconnecting...",
            data: {
              progress: 99,
              status: ReportStatus.PROCESSING,
              message: "Analysis is still running. Reconnecting...",
            },
            timestamp: Date.now(),
          });
          await cleanup();
        }, STREAM_TIMEOUT_MS);

        // ── 5. Forward every published event ─────────────────────────────
        await subscriber.subscribe(channel, async (message) => {
          if (done) return;

          let event: SSEEvent;
          try {
            event = JSON.parse(message) as SSEEvent;
          } catch {
            return; // malformed message — skip
          }

          push(event);

          // Close stream once report is ready or fatally failed
          if (
            event.type === SSEEventType.REPORT_READY ||
            event.type === SSEEventType.ERROR
          ) {
            await cleanup();
          }
        });

        // ── 6. Emit initial "connected" event so browser knows we're live ─
        push({
          type: SSEEventType.PROGRESS,
          reportId: id,
          progress: 0,
          message: "Connected - waiting for agents...",
          data: { progress: 0, status: ReportStatus.QUEUED, message: "Connected — waiting for agents…" },
          timestamp: Date.now(),
        });

      } catch (err) {
        console.error(`[stream:${id}] Setup error:`, err);
        push({
          type: SSEEventType.ERROR,
          reportId: id,
          progress: 100,
          error: "Stream setup failed. Please refresh.",
          data: { message: "Stream setup failed. Please refresh." },
          timestamp: Date.now(),
        });
        await cleanup();
      }
    },
  });

  return new Response(stream, {
    headers: {
      // SSE required headers
      "Content-Type":  "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "Connection":    "keep-alive",
      "X-Accel-Buffering": "no",   // disable Nginx buffering

      // CORS — adjust to your domain in production
      "Access-Control-Allow-Origin":  process.env.APP_URL ?? "*",
      "Access-Control-Allow-Headers": "Cache-Control",

      // Security
      "X-Content-Type-Options": "nosniff",
    },
  });
}
