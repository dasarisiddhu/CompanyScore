// =============================================================================
// apps/agent/src/cache/redis.ts
//
// Centralised Redis client + typed cache helpers for the agent worker.
//
// Three separate connections (BullMQ requirement):
//   - default   → general GET/SET/DEL
//   - publisher → SSE event publishing (PUBLISH)
//   - subscriber→ used by bullmq.ts for SUBSCRIBE
//
// All helpers are null-safe — a Redis outage never crashes the worker,
// it just skips the cache and hits the source again.
// =============================================================================

import { createClient, RedisClientType } from "redis";
import { CompanyReport } from "@companyscore/shared-types";

// ─── Config ───────────────────────────────────────────────────────────────────

const REDIS_URL    = process.env.REDIS_URL        ?? "redis://localhost:6379";
const KEY_PREFIX   = process.env.REDIS_KEY_PREFIX ?? "cs:";
const REPORT_TTL   = Number(process.env.REDIS_REPORT_TTL  ?? 86_400);  // 24 h
const AGENT_TTL    = Number(process.env.REDIS_AGENT_TTL   ?? 3_600);   // 1 h
const SEARCH_TTL   = Number(process.env.REDIS_SEARCH_TTL  ?? 300);     // 5 min

// ─── Connection factory ───────────────────────────────────────────────────────

function makeClient(name: string): RedisClientType {
  const client = createClient({ url: REDIS_URL }) as RedisClientType;

  client.on("error",        (err) => console.error(`[redis:${name}] error`, err));
  client.on("reconnecting", ()    => console.warn(`[redis:${name}] reconnecting…`));
  client.on("ready",        ()    => console.log(`[redis:${name}] connected ✓`));

  return client;
}

// ─── Singleton clients ────────────────────────────────────────────────────────

let _default:    RedisClientType | null = null;
let _publisher:  RedisClientType | null = null;

export async function getRedis(): Promise<RedisClientType> {
  if (!_default) {
    _default = makeClient("default");
    await _default.connect();
  }
  return _default;
}

export async function getPublisher(): Promise<RedisClientType> {
  if (!_publisher) {
    _publisher = makeClient("publisher");
    await _publisher.connect();
  }
  return _publisher;
}

// A fresh subscriber connection — caller is responsible for lifecycle
export function makeSubscriber(): RedisClientType {
  return makeClient("subscriber");
}

export async function disconnectAll(): Promise<void> {
  await _default?.disconnect();
  await _publisher?.disconnect();
  _default   = null;
  _publisher = null;
}

// =============================================================================
// Key builders
// =============================================================================

export const keys = {
  report:      (id: string)           => `${KEY_PREFIX}report:${id}`,
  job:         (idKey: string)        => `${KEY_PREFIX}job:${idKey}`,
  stream:      (reportId: string)     => `${KEY_PREFIX}stream:${reportId}`,
  agentResult: (reportId: string, agent: string) =>
                                         `${KEY_PREFIX}agent:${reportId}:${agent}`,
  searchCache: (query: string, region: string) =>
                                         `${KEY_PREFIX}search:${region}:${query.toLowerCase().trim()}`,
  rateLimitIp: (ip: string)           => `${KEY_PREFIX}rl:${ip}`,
};

// =============================================================================
// Report cache
// =============================================================================

export async function cacheReport(report: CompanyReport): Promise<void> {
  try {
    const r = await getRedis();
    await r.setEx(keys.report(report.id), REPORT_TTL, JSON.stringify(report));
  } catch (err) {
    console.error("[cache] cacheReport error:", err);
  }
}

export async function getCachedReport(id: string): Promise<CompanyReport | null> {
  try {
    const r   = await getRedis();
    const raw = await r.get(keys.report(id));
    return raw ? (JSON.parse(raw) as CompanyReport) : null;
  } catch {
    return null;
  }
}

export async function invalidateReport(id: string): Promise<void> {
  try {
    const r = await getRedis();
    await r.del(keys.report(id));
  } catch { /* non-critical */ }
}

// =============================================================================
// Per-agent result cache
// (Avoids re-running a slow agent if the orchestrator retries)
// =============================================================================

export async function cacheAgentResult<T>(
  reportId: string,
  agent: string,
  result: T
): Promise<void> {
  try {
    const r = await getRedis();
    await r.setEx(
      keys.agentResult(reportId, agent),
      AGENT_TTL,
      JSON.stringify(result)
    );
  } catch { /* non-critical */ }
}

export async function getCachedAgentResult<T>(
  reportId: string,
  agent: string
): Promise<T | null> {
  try {
    const r   = await getRedis();
    const raw = await r.get(keys.agentResult(reportId, agent));
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

// =============================================================================
// Search result cache
// =============================================================================

export async function cacheSearchResults<T>(
  query: string,
  region: string,
  results: T
): Promise<void> {
  try {
    const r = await getRedis();
    await r.setEx(
      keys.searchCache(query, region),
      SEARCH_TTL,
      JSON.stringify(results)
    );
  } catch { /* non-critical */ }
}

export async function getCachedSearchResults<T>(
  query: string,
  region: string
): Promise<T | null> {
  try {
    const r   = await getRedis();
    const raw = await r.get(keys.searchCache(query, region));
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

// =============================================================================
// SSE event publishing
// =============================================================================

export async function publishSSEEvent(
  reportId: string,
  event: object
): Promise<void> {
  try {
    const pub = await getPublisher();
    await pub.publish(keys.stream(reportId), JSON.stringify(event));
  } catch (err) {
    console.error(`[cache] publishSSEEvent error for ${reportId}:`, err);
  }
}

// =============================================================================
// Generic utilities
// =============================================================================

/** Increment a counter — used for rate limiting */
export async function increment(
  key: string,
  ttlSeconds: number
): Promise<number> {
  try {
    const r     = await getRedis();
    const count = await r.incr(key);
    if (count === 1) await r.expire(key, ttlSeconds);
    return count;
  } catch {
    return 0; // fail open
  }
}

/** Simple distributed lock — returns true if lock acquired */
export async function acquireLock(
  key: string,
  ttlSeconds = 120
): Promise<boolean> {
  try {
    const r      = await getRedis();
    const result = await r.set(
      `${KEY_PREFIX}lock:${key}`,
      "1",
      { NX: true, EX: ttlSeconds }
    );
    return result === "OK";
  } catch {
    return true; // fail open — don't block work on Redis outage
  }
}

export async function releaseLock(key: string): Promise<void> {
  try {
    const r = await getRedis();
    await r.del(`${KEY_PREFIX}lock:${key}`);
  } catch { /* non-critical */ }
}