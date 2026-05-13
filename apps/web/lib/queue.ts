// =============================================================================
// apps/web/lib/queue.ts
//
// Thin client-side wrapper around BullMQ.
// Used by the POST /api/report route to enqueue analysis jobs.
//
// The actual worker that processes jobs lives in:
//   apps/agent/src/queue/bullmq.ts
//
// This file only ADDS jobs — it never processes them.
// =============================================================================

import { Queue } from "bullmq";
import IORedis from "ioredis";
import { DisambiguateRequest } from "@companyscore/shared-types";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface EnqueuePayload {
  reportId:    string;
  companyName: string;
  domain?:     string;
  websiteUrl?: string;
  region:      DisambiguateRequest["region"];
  userId?:     string;
}

export interface EnqueueResult {
  jobId:    string;
  reportId: string;
  position: number; // queue depth at time of enqueue
}

// ─── Queue singleton ──────────────────────────────────────────────────────────

let _queue: Queue | null = null;

function createRedisConnection() {
  return new IORedis(process.env.REDIS_URL ?? "redis://localhost:6379", {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
}

function getQueue(): Queue {
  if (_queue) return _queue;

  _queue = new Queue(process.env.BULLMQ_QUEUE_NAME ?? "reports", {
    connection: createRedisConnection(),
    defaultJobOptions: {
      attempts:    Number(process.env.BULLMQ_RETRIES     ?? 2),
      backoff:     { type: "exponential", delay: 4_000 },
      removeOnComplete: { count: 200 },  // keep last 200 completed jobs
      removeOnFail:     { count: 100 },  // keep last 100 failed jobs
    },
  });

  return _queue;
}

// ─── enqueueReport ────────────────────────────────────────────────────────────

/**
 * Add a company analysis job to the BullMQ queue.
 *
 * - jobId is set to reportId so the GET /api/report/:id route can look it up
 * - If a job with the same ID already exists, BullMQ silently ignores the add
 *   (idempotent by default when jobId is explicit)
 */
export async function enqueueReport(payload: EnqueuePayload): Promise<EnqueueResult> {
  const q = getQueue();

  const job = await q.add(
    "analyse",          // job name (used for filtering in Bull Board)
    payload,
    {
      jobId:   payload.reportId,   // deterministic — enables dedup
      priority: payload.userId ? 1 : 5,  // logged-in users get higher priority
    }
  );

  // Queue depth — useful for "position in queue" UX
  const waiting = await q.getWaitingCount();

  return {
    jobId:    job.id ?? payload.reportId,
    reportId: payload.reportId,
    position: waiting,
  };
}

// ─── Queue health (used by /api/health) ──────────────────────────────────────

export interface QueueHealth {
  waiting:   number;
  active:    number;
  completed: number;
  failed:    number;
  isPaused:  boolean;
}

export async function getQueueHealth(): Promise<QueueHealth> {
  const q = getQueue();
  const [waiting, active, completed, failed, isPaused] = await Promise.all([
    q.getWaitingCount(),
    q.getActiveCount(),
    q.getCompletedCount(),
    q.getFailedCount(),
    q.isPaused(),
  ]);
  return { waiting, active, completed, failed, isPaused };
}

// ─── Graceful teardown (call in tests / dev server shutdown) ─────────────────

export async function closeQueue(): Promise<void> {
  if (_queue) {
    await _queue.close();
    _queue = null;
  }
}
