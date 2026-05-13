import { NextRequest, NextResponse } from "next/server";
import Typesense from "typesense";
import {
  SearchRequest,
  SearchResponse,
  DisambiguationCandidate,
} from "@companyscore/shared-types";
import { searchWikidataCompanies } from "@/lib/freeSearch";

const ts = new Typesense.Client({
  nodes: [
    {
      host: process.env.TYPESENSE_HOST ?? "localhost",
      port: Number(process.env.TYPESENSE_PORT ?? 8108),
      protocol: "http",
    },
  ],
  apiKey: process.env.TYPESENSE_API_KEY ?? "xyz",
  connectionTimeoutSeconds: 3,
});

const ipHits = new Map<string, { count: number; reset: number }>();
const RPM_LIMIT = Number(process.env.SEARCH_RPM_LIMIT ?? 30);

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = ipHits.get(ip);
  if (!entry || now > entry.reset) {
    ipHits.set(ip, { count: 1, reset: now + 60_000 });
    return true;
  }
  if (entry.count >= RPM_LIMIT) return false;
  entry.count++;
  return true;
}

async function typesenseSearch(query: string): Promise<DisambiguationCandidate[]> {
  try {
    const result = await ts
      .collections(process.env.TYPESENSE_COLLECTION ?? "companies")
      .documents()
      .search({
        q: query,
        query_by: "name,domain,industry",
        per_page: 5,
        sort_by: "_text_match:desc",
      });

    return (result.hits ?? []).map((hit: any, i: number) => ({
      id: hit.document.id,
      name: hit.document.name,
      domain: hit.document.domain,
      snippet: hit.document.description ?? "",
      sourceUrl: `https://${hit.document.domain}`,
      region: hit.document.region ?? "GLOBAL",
      confidence: Math.max(0.5, 1 - i * 0.1),
      logoUrl: hit.document.logoUrl,
      industry: hit.document.industry,
      headcount: hit.document.headcount,
    }));
  } catch {
    return [];
  }
}

function mergeCandidates(
  tsCandidates: DisambiguationCandidate[],
  freeCandidates: DisambiguationCandidate[]
): DisambiguationCandidate[] {
  const seen = new Set<string>();
  const merged: DisambiguationCandidate[] = [];

  for (const candidate of [...tsCandidates, ...freeCandidates]) {
    const key = (candidate.domain || candidate.name).toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(candidate);
    }
  }

  return merged.sort((a, b) => b.confidence - a.confidence).slice(0, 6);
}

async function logSearch(query: string, ip: string, resultCount: number) {
  try {
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    await pool.query(
      `INSERT INTO search_logs (query, ip_hash, result_count, created_at)
       VALUES ($1, md5($2), $3, now())`,
      [query.slice(0, 120), ip, resultCount]
    );
    await pool.end();
  } catch {
    // Search logging is best-effort only.
  }
}

export async function GET(req: NextRequest) {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("x-real-ip") ??
    "unknown";

  if (!checkRateLimit(ip)) {
    return NextResponse.json(
      { error: "Too many requests. Please slow down." },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const { searchParams } = req.nextUrl;
  const q = searchParams.get("q")?.trim() ?? "";
  const region = (searchParams.get("region") ?? "GLOBAL") as SearchRequest["region"];

  if (!q || q.length < 2) {
    return NextResponse.json(
      { error: "Query must be at least 2 characters." },
      { status: 400 }
    );
  }

  if (q.length > 120) {
    return NextResponse.json({ error: "Query too long." }, { status: 400 });
  }

  const cleanQ = q.replace(/<[^>]*>/g, "").replace(/[\x00-\x1F]/g, "").trim();

  try {
    const tsCandidates = await typesenseSearch(cleanQ);
    const freeCandidates =
      tsCandidates.length < 3
        ? await searchWikidataCompanies(cleanQ, region, 6)
        : [];

    const candidates = mergeCandidates(tsCandidates, freeCandidates);
    logSearch(cleanQ, ip, candidates.length);

    const response: SearchResponse = {
      query: cleanQ,
      candidates,
      totalFound: candidates.length,
    };

    return NextResponse.json(response, {
      headers: {
        "Cache-Control": "public, s-maxage=120, stale-while-revalidate=300",
        "X-Results": String(candidates.length),
      },
    });
  } catch (err) {
    console.error("[search] Unhandled error:", err);
    return NextResponse.json(
      { error: "Search failed. Please try again." },
      { status: 500 }
    );
  }
}
