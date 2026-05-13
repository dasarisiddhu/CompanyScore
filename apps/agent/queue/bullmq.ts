// ==============================================================
// CompanyScore — BullMQ Job Queue
//
// Manages async report generation jobs. Each search request
// creates a BullMQ job. The worker calls the orchestrator and
// streams SSE events back to connected clients via Redis pub/sub.
//
// Queue: "reports"
// Worker: processes one report at a time per job
// SSE:    clients subscribe to a Redis channel keyed by reportId
// ==============================================================

import { config } from "dotenv";
import { resolve } from "path";
config({ path: resolve(process.cwd(), "../../.env") });

import { Queue, Worker, Job, QueueEvents } from "bullmq";
import IORedis from "ioredis";
import { randomUUID } from "crypto";

import {
  type Region,
  type SearchRequest,
  type SSEEvent,
} from "@companyscore/shared-types";

import { orchestrate }         from "../orchestrator/index.js";
import { createReport }        from "../db/report.js";

// --------------------------------------------------------------
// REDIS CONNECTION
// BullMQ requires a dedicated IORedis connection (not shared)
// --------------------------------------------------------------

function createRedisConnection() {
  return new IORedis(process.env.REDIS_URL ?? "redis://localhost:6379", {
    maxRetriesPerRequest: null, // Required by BullMQ
    enableReadyCheck:     false,
  });
}

// Two connections: one for queue ops, one for pub/sub
const queueConnection  = createRedisConnection();
const pubsubConnection = createRedisConnection();
const subConnection    = createRedisConnection();

// --------------------------------------------------------------
// QUEUE DEFINITION
// --------------------------------------------------------------

export const reportQueue = new Queue<ReportJobData, unknown, string>("reports", {
  connection: queueConnection,
  defaultJobOptions: {
    attempts:    parseInt(process.env.QUEUE_JOB_RETRIES ?? "2"),
    backoff:     { type: "exponential", delay: 3000 },
    removeOnComplete: { count: 100 },
    removeOnFail:     { count: 50  },
  },
});

export const queueEvents = new QueueEvents("reports", {
  connection: createRedisConnection(),
});

// --------------------------------------------------------------
// JOB DATA TYPE
// --------------------------------------------------------------

export interface ReportJobData {
  reportId:            string;
  request?:            SearchRequest;
  companyName?:        string;
  domain?:             string;
  websiteUrl?:         string;
  region?:             Region;
  userId?:             string;
  registrationNumber?: string;
  selectedCandidateId?: string;
}

// --------------------------------------------------------------
// SSE CHANNEL HELPERS
// Clients subscribe to `sse:{reportId}` Redis channel.
// Worker publishes events as JSON strings to the same channel.
// --------------------------------------------------------------

const sseChannel = (reportId: string) => `${process.env.REDIS_KEY_PREFIX ?? "cs:"}stream:${reportId}`;

/** Publish an SSE event to all subscribers for a given report */
async function publishSSEEvent(reportId: string, event: SSEEvent): Promise<void> {
  await pubsubConnection.publish(sseChannel(reportId), JSON.stringify(event));
}

/**
 * Subscribe to SSE events for a report.
 * Returns an unsubscribe function.
 */
export function subscribeToReport(
  reportId: string,
  onEvent:  (event: SSEEvent) => void
): () => void {
  const channel = sseChannel(reportId);

  subConnection.subscribe(channel);

  const handler = (ch: string, message: string) => {
    if (ch !== channel) return;
    try {
      const event = JSON.parse(message) as SSEEvent;
      onEvent(event);
    } catch {
      // Malformed message — ignore
    }
  };

  subConnection.on("message", handler);

  // Return cleanup function
  return () => {
    subConnection.unsubscribe(channel);
    subConnection.off("message", handler);
  };
}

// --------------------------------------------------------------
// ENQUEUE A REPORT JOB
// Called by the API route when a user submits a search
// --------------------------------------------------------------

export async function enqueueReport(
  request:             SearchRequest,
  selectedCandidateId?: string
): Promise<string> {
  // Create a unique report ID
  const reportId = randomUUID();

  // Persist a QUEUED placeholder in Postgres immediately
  // so the frontend can start polling / SSE before the job runs
  await createReport({
    id: reportId,
    companyName: request.companyName,
    companyDomain: request.domain ?? request.websiteUrl ?? "",
    region: request.region ?? "GLOBAL",
    userId: request.userId,
  });

  // Add to BullMQ queue
  await reportQueue.add(
    "generate-report",
    { reportId, request, selectedCandidateId },
    {
      jobId: reportId, // Use reportId as jobId for deduplication
    }
  );

  console.log(`[queue] Enqueued report job: ${reportId} for "${request.companyName}"`);
  return reportId;
}

// --------------------------------------------------------------
// WORKER — processes report jobs
// --------------------------------------------------------------

export const reportWorker = new Worker<ReportJobData, unknown, string>(
  "reports",
  async (job: Job<ReportJobData>) => {
    const { reportId, selectedCandidateId } = job.data;
    const request: SearchRequest = job.data.request ?? {
      companyName: job.data.companyName ?? "",
      domain: job.data.domain,
      websiteUrl: job.data.websiteUrl,
      region: job.data.region ?? "GLOBAL",
      userId: job.data.userId,
      registrationNumber: job.data.registrationNumber,
    };

    console.log(`[worker] Processing job ${job.id} - reportId: ${reportId}`);

    await createReport({
      id: reportId,
      companyName: request.companyName,
      companyDomain: request.domain ?? request.websiteUrl ?? "",
      region: request.region ?? "GLOBAL",
      userId: request.userId,
    });

    // The onEvent callback bridges orchestrator SSE events → Redis pub/sub
    const onEvent = async (event: SSEEvent) => {
      await publishSSEEvent(reportId, event);

      // Also update job progress for BullMQ dashboard visibility
      const progressValue = Math.min(Math.max(event.progress, 0), 100);
      await job.updateProgress(progressValue);
    };

    try {
      const result = await orchestrate(request, reportId, {
        onEvent,
        selectedCandidateId,
      });

      if (result.needsDisambiguation) {
        // Publish disambiguation event so SSE stream knows to pause
        await publishSSEEvent(reportId, {
          type:     "agent:started",
          message:  "Multiple companies found — disambiguation required",
          progress: 0,
        });
      }

      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[worker] Job ${job.id} failed:`, message);

      // Publish error event so frontend can show an error state
      await publishSSEEvent(reportId, {
        type:    "error",
        message: `Report generation failed: ${message}`,
        progress: 100,
        error:   message,
      });

      throw err; // Let BullMQ handle retry logic
    }
  },
  {
    connection:  createRedisConnection(),
    concurrency: parseInt(process.env.QUEUE_AGENT_CONCURRENCY ?? "6"),
    // Extend lock duration for long-running jobs (ms)
    lockDuration: 120_000,
    // How often to renew the lock
    lockRenewTime: 30_000,
  }
);

// --------------------------------------------------------------
// WORKER EVENT LISTENERS
// --------------------------------------------------------------

reportWorker.on("completed", (job) => {
  console.log(`[worker] ✅ Job ${job.id} completed`);
});

reportWorker.on("failed", (job, err) => {
  console.error(`[worker] ❌ Job ${job?.id} failed (attempt ${job?.attemptsMade}):`, err.message);
});

reportWorker.on("stalled", (jobId) => {
  console.warn(`[worker] ⚠️ Job ${jobId} stalled — will retry`);
});

reportWorker.on("error", (err) => {
  console.error("[worker] Worker error:", err);
});

// --------------------------------------------------------------
// QUEUE HEALTH CHECK — used by /health API endpoint
// --------------------------------------------------------------

export async function getQueueHealth(): Promise<{
  waiting:    number;
  active:     number;
  completed:  number;
  failed:     number;
  delayed:    number;
}> {
  const [waiting, active, completed, failed, delayed] = await Promise.all([
    reportQueue.getWaitingCount(),
    reportQueue.getActiveCount(),
    reportQueue.getCompletedCount(),
    reportQueue.getFailedCount(),
    reportQueue.getDelayedCount(),
  ]);
  return { waiting, active, completed, failed, delayed };
}

// --------------------------------------------------------------
// GRACEFUL SHUTDOWN
// --------------------------------------------------------------

export async function shutdownQueue(): Promise<void> {
  console.log("[queue] Shutting down gracefully…");
  await reportWorker.close();
  await reportQueue.close();
  await queueEvents.close();
  queueConnection.disconnect();
  pubsubConnection.disconnect();
  subConnection.disconnect();
  console.log("[queue] Shutdown complete.");
}

// Handle process signals
process.on("SIGTERM", shutdownQueue);
process.on("SIGINT",  shutdownQueue);
