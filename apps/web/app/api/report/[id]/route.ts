// =============================================================================
// apps/web/app/api/report/[id]/route.ts
//
// GET /api/report/:id
//
// Flow:
//   1. Validate UUID
//   2. Redis cache check → return if hit
//   3. Postgres lookup → return + warm Redis
//   4. Check BullMQ for in-progress job → return { status: "processing", progress }
//   5. 404 if nothing found
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "redis";
import { Pool } from "pg";
import { Queue } from "bullmq";
import IORedis from "ioredis";
import { CompanyReport, ReportStatus } from "@companyscore/shared-types";

// ─── Singletons ───────────────────────────────────────────────────────────────

let redis: ReturnType<typeof createClient> | null = null;
let pg: Pool | null = null;
let queue: Queue | null = null;

async function getRedis() {
  if (!redis) {
    redis = createClient({ url: process.env.REDIS_URL ?? "redis://localhost:6379" });
    await redis.connect();
  }
  return redis;
}

function getPg() {
  if (!pg) pg = new Pool({ connectionString: process.env.DATABASE_URL });
  return pg;
}

function getQueue() {
  if (!queue) {
    queue = new Queue(process.env.BULLMQ_QUEUE_NAME ?? "reports", {
      connection: new IORedis(process.env.REDIS_URL ?? "redis://localhost:6379", {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
      }),
    });
  }
  return queue;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CACHE_PREFIX = process.env.REDIS_KEY_PREFIX ?? "cs:";
const REPORT_TTL   = Number(process.env.REDIS_REPORT_TTL ?? 86400);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function fromRedis(id: string): Promise<CompanyReport | null> {
  try {
    const r   = await getRedis();
    const raw = await r.get(`${CACHE_PREFIX}report:${id}`);
    return raw ? (JSON.parse(raw) as CompanyReport) : null;
  } catch {
    return null;
  }
}

async function fromPostgres(id: string): Promise<CompanyReport | null> {
  try {
    const pool = getPg();
    const { rows } = await pool.query<{ data: CompanyReport }>(
      `SELECT data FROM reports WHERE id = $1 LIMIT 1`,
      [id]
    );
    return rows[0]?.data ?? null;
  } catch {
    return null;
  }
}

async function warmRedis(id: string, report: CompanyReport) {
  try {
    const r = await getRedis();
    await r.setEx(`${CACHE_PREFIX}report:${id}`, REPORT_TTL, JSON.stringify(report));
  } catch {
    // Non-critical
  }
}

interface JobProgress {
  status: ReportStatus;
  progress: number;
  currentAgent?: string;
}

async function fromQueue(id: string): Promise<JobProgress | null> {
  try {
    const q   = getQueue();
    const job = await q.getJob(id);
    if (!job) return null;

    const state = await job.getState();

    if (state === "active" || state === "waiting" || state === "delayed") {
      return {
        status: state === "active" ? ReportStatus.PROCESSING : ReportStatus.QUEUED,
        progress: (job.progress as number) ?? 0,
        currentAgent: (job.data as any)?.currentAgent,
      };
    }

    if (state === "failed") {
      return { status: ReportStatus.FAILED, progress: 0 };
    }

    return null;
  } catch {
    return null;
  }
}

// =============================================================================
// GET handler
// =============================================================================

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  const { id } = params;

  // ── Validate UUID ──────────────────────────────────────────────────────────
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Invalid report ID format." }, { status: 400 });
  }

  // ── 1. Redis (fastest) ─────────────────────────────────────────────────────
  const cached = await fromRedis(id);
  if (cached) {
    return NextResponse.json(cached, {
      headers: {
        "X-Cache": "HIT:redis",
        "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600",
      },
    });
  }

  // ── 2. Postgres ────────────────────────────────────────────────────────────
  const dbReport = await fromPostgres(id);
  if (dbReport?.status === ReportStatus.COMPLETED) {
    // Warm Redis for next hit
    warmRedis(id, dbReport);

    return NextResponse.json(dbReport, {
      headers: {
        "X-Cache": "HIT:db",
        "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600",
      },
    });
  }

  // ── 3. BullMQ — job still running ─────────────────────────────────────────
  const jobStatus = await fromQueue(id);
  if (jobStatus) {
    return NextResponse.json(
      {
        id,
        status: jobStatus.status,
        progress: jobStatus.progress,
        currentAgent: jobStatus.currentAgent ?? null,
      },
      {
        status: 202,
        headers: {
          "X-Cache": "MISS",
          "Cache-Control": "no-store",
        },
      }
    );
  }

  // ── 4. Not found ───────────────────────────────────────────────────────────
  if (dbReport) {
    return NextResponse.json(
      {
        id,
        status: dbReport.status ?? ReportStatus.PROCESSING,
        progress: 0,
        currentAgent: null,
      },
      {
        status: 202,
        headers: {
          "X-Cache": "HIT:db-pending",
          "Cache-Control": "no-store",
        },
      }
    );
  }

  return NextResponse.json(
    { error: "Report not found. It may have expired or never existed." },
    { status: 404 }
  );
}
