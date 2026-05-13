// ==============================================================
// CompanyScore — Frontend API Client
// apps/web/lib/api.ts
//
// Typed fetch wrappers for all backend endpoints.
// Used by pages, components, and the Zustand store.
// No external HTTP library — plain fetch with typed responses.
// ==============================================================

import type {
  SearchRequest,
  SearchResponse,
  CompanyReport,
  DisambiguateRequest,
  SSEEvent,
} from "@companyscore/shared-types";

// --------------------------------------------------------------
// BASE CONFIG
// --------------------------------------------------------------

const AGENT_API = process.env.NEXT_PUBLIC_AGENT_API_URL ?? "/api";

class ApiError extends Error {
  constructor(
    public status:  number,
    public message: string,
    public code?:   string
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    let code: string | undefined;
    try {
      const body = await res.json();
      message = body.error ?? body.message ?? message;
      code    = body.code;
    } catch { /* body wasn't JSON */ }
    throw new ApiError(res.status, message, code);
  }
  return res.json() as Promise<T>;
}

// --------------------------------------------------------------
// 1. SEARCH — disambiguate a company name
//    POST /api/search
// --------------------------------------------------------------

export async function searchCompany(
  request: SearchRequest
): Promise<SearchResponse> {
  const res = await fetch(`${AGENT_API}/search`, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(request),
  });
  return handleResponse<SearchResponse>(res);
}

// --------------------------------------------------------------
// 2. ENQUEUE REPORT — start a new report generation job
//    POST /api/report
// --------------------------------------------------------------

export interface EnqueueReportRequest {
  companyName:          string;
  registrationNumber?:  string;
  websiteUrl?:          string;
  region?:              string;
  selectedCandidateId?: string;
}

export interface EnqueueReportResponse {
  reportId: string;
  /** true = report already exists and is returned in `report` */
  cached:   boolean;
  report?:  CompanyReport;
}

export async function enqueueReport(
  payload: EnqueueReportRequest
): Promise<EnqueueReportResponse> {
  const res = await fetch(`${AGENT_API}/report`, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(payload),
  });
  return handleResponse<EnqueueReportResponse>(res);
}

// --------------------------------------------------------------
// 3. GET REPORT — fetch a completed (or in-progress) report
//    GET /api/report/[id]
// --------------------------------------------------------------

export interface GetReportResponse {
  report:    CompanyReport | null;
  status:    string;   // QUEUED | IN_PROGRESS | COMPLETE | FAILED
  progress?: number;   // 0–100, present when IN_PROGRESS
}

export async function getReport(reportId: string): Promise<GetReportResponse> {
  const res = await fetch(`${AGENT_API}/report/${reportId}`, {
    // Don't cache in-progress reports
    cache: "no-store",
  });
  return handleResponse<GetReportResponse>(res);
}

// --------------------------------------------------------------
// 4. SSE STREAM — subscribe to live agent progress events
//    GET /api/report/[id]/stream
//
// Returns a cleanup function — call it to close the connection.
// --------------------------------------------------------------

export function streamReport(
  reportId:  string,
  callbacks: {
    onEvent:    (event: SSEEvent) => void;
    onError?:   (err: Event) => void;
    onOpen?:    () => void;
  }
): () => void {
  const url = `${AGENT_API}/report/${reportId}/stream`;
  const es  = new EventSource(url);

  es.onopen = () => callbacks.onOpen?.();

  es.onmessage = (e: MessageEvent) => {
    try {
      const event = JSON.parse(e.data) as SSEEvent;
      callbacks.onEvent(event);

      // Auto-close once the report is ready or errored
      if (event.type === "report:ready" || event.type === "error") {
        es.close();
      }
    } catch {
      // Malformed event — ignore
    }
  };

  es.onerror = (err) => {
    callbacks.onError?.(err);
    es.close();
  };

  // Return cleanup
  return () => es.close();
}

// --------------------------------------------------------------
// 5. DISAMBIGUATE — user picks a company from candidates
//    POST /api/report/disambiguate
// --------------------------------------------------------------

export async function disambiguateReport(
  payload: { reportId: string; selectedCandidateId: string }
): Promise<{ reportId: string }> {
  const res = await fetch(`${AGENT_API}/report/disambiguate`, {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(payload),
  });
  return handleResponse<{ reportId: string }>(res);
}

// --------------------------------------------------------------
// 6. EXPORT PDF — request a PDF export (Pro tier)
//    POST /api/report/[id]/export
// --------------------------------------------------------------

export async function exportReportPdf(
  reportId: string
): Promise<{ downloadUrl: string }> {
  const res = await fetch(`${AGENT_API}/report/${reportId}/export`, {
    method: "POST",
  });
  return handleResponse<{ downloadUrl: string }>(res);
}

// --------------------------------------------------------------
// EXPORT ERROR CLASS — for typed error handling in components
// --------------------------------------------------------------

export { ApiError };
