# Replace All Paid Services with Free Alternatives & Run the App

## Problem
The CompanyScore project depends on several paid/API-key-gated services that prevent it from working out of the box:

| Service | Used In | Status | Cost |
|---------|---------|--------|------|
| **Reddit API** (snoowrap) | `socialAgent.ts` | Requires `REDDIT_CLIENT_ID` + `REDDIT_CLIENT_SECRET` | Free tier exists but requires app registration |
| **Apify** (Glassdoor scraper) | `webAgent.ts` | Requires `APIFY_TOKEN` | Paid ($49/mo+) |
| **Crunchbase API** | `layoffAgent.ts` | Requires `CRUNCHBASE_API_KEY` | Paid ($999/yr+) |
| **MCA API** | `govAgent.ts` | Requires `MCA_API_KEY` | Government API, often unavailable |
| **Companies House API** | `govAgent.ts` | Requires `COMPANIES_HOUSE_API_KEY` | Free but needs registration |
| **BrightData Proxy** | `hiringAgent.ts` | Optional, for scraping | Paid |

### Services Already Free (No Changes Needed)
| Service | Used In | Cost |
|---------|---------|------|
| **Google News RSS** | `freeSearch.ts` | ✅ Free, no key |
| **Wikidata API** | `freeSearch.ts` | ✅ Free, no key |
| **SEC EDGAR** | `govAgent.ts` | ✅ Free, no key |
| **Layoffs.fyi scraping** | `layoffAgent.ts` | ✅ Free, public HTML |
| **Gemini AI** (scoring LLM) | `engine.ts` | ✅ Free tier (you already have a key) |
| **Groq** (fallback LLM) | `engine.ts` | ✅ Free tier |

---

## Proposed Changes

### 1. Social Agent — Replace Reddit API with Free Google News RSS Proxy

#### [MODIFY] [socialAgent.ts](file:///c:/Users/sai%20siddhartha%20raj/companyscore/apps/agent/agents/socialAgent.ts)

**Replace**: `snoowrap` Reddit API client  
**With**: Google News RSS search targeting `site:reddit.com` queries (already proven in `freeSearch.ts`)

- Remove `import Snoowrap` and the Reddit client setup
- Rewrite `fetchRedditSignals()` to use `searchGoogleNewsRss()` with `site:reddit.com` queries
- This returns Reddit post titles + snippets for free, no API key needed
- Keep all sentiment scoring logic intact (keyword matching, recency weighting)
- Quora and LinkedIn CSE functions already return empty — no change needed there

---

### 2. Web Agent — Remove Apify (Glassdoor), Keep Free Fallbacks

#### [MODIFY] [webAgent.ts](file:///c:/Users/sai%20siddhartha%20raj/companyscore/apps/agent/agents/webAgent.ts)

- Remove `import { ApifyClient }` and the Apify client instantiation
- Rewrite `fetchGlassdoor()` to use Google News RSS with `site:glassdoor.com` queries
- Extract rating from snippets (Glassdoor snippets often contain "Rated X.X")
- Trustpilot already returns empty — no change

---

### 3. Layoff Agent — Already Has Free Fallback, Just Clean Up

#### [MODIFY] [layoffAgent.ts](file:///c:/Users/sai%20siddhartha%20raj/companyscore/apps/agent/agents/layoffAgent.ts)

- Crunchbase already falls back to `inferFundingFromSearch()` using Google News RSS when `CRUNCHBASE_API_KEY` is empty ✅
- No code changes needed — just verify it works

---

### 4. Gov Agent — Already Gracefully Handles Missing Keys

#### No changes needed
- MCA, Companies House, SEC EDGAR all have `try/catch` blocks
- SEC EDGAR needs no API key — works out of the box
- When MCA/Companies House keys are empty, the agent gracefully degrades

---

### 5. Remove `snoowrap` and `apify-client` Dependencies

#### [MODIFY] [package.json](file:///c:/Users/sai%20siddhartha%20raj/companyscore/apps/agent/package.json)

- Remove `"snoowrap": "^1.23.0"` from dependencies
- Remove `"apify-client": "^2.12.0"` from dependencies

---

### 6. Clean Up .env — Remove Paid-Service Variables

#### [MODIFY] [.env](file:///c:/Users/sai%20siddhartha%20raj/companyscore/.env)

- Remove `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, `REDDIT_USER_AGENT`
- Remove `APIFY_TOKEN`, `APIFY_ACTOR_GLASSDOOR`
- Keep all free-tier variables (Gemini, Groq, SEC, Typesense, etc.)

---

## How to Run the App

> [!IMPORTANT]  
> **Prerequisites**: Docker Desktop, Node.js ≥ 20, npm

### Step-by-step:

```bash
# 1. Start infrastructure (Postgres, Redis, Typesense)
docker-compose up -d

# 2. Install dependencies (from project root)
npm install

# 3. Run database migrations
# (Windows PowerShell — use psql or run via Docker)
docker exec -i cs_postgres psql -U postgres -d companyscore < infra/postgres/init.sql

# 4. Start BACKEND (agent worker — processes BullMQ jobs)
npm run dev:agent

# 5. Start FRONTEND (Next.js web app — in a SEPARATE terminal)
npm run dev:web
```

- **Frontend**: http://localhost:3000
- **Backend**: Runs as a BullMQ worker (no separate HTTP port — communicates via Redis queue)
- The Next.js app has API routes (`apps/web/app/api/`) that enqueue jobs to the BullMQ queue, and the agent worker picks them up

---

## Verification Plan

### Automated Tests
- Run `npm run typecheck` to verify no TypeScript errors after changes
- Run `npm run build` to verify both apps compile

### Manual Verification
- Start the full stack and search for a well-known company (e.g., "Google", "Infosys")
- Verify the social agent returns Reddit data via Google News RSS
- Verify the web agent returns Glassdoor data from snippets
- Check SSE stream shows agent progress in the UI

---

## Open Questions

> [!NOTE]
> The Reddit data quality from Google News RSS will be slightly lower than the direct Reddit API — you get titles + snippets rather than full post text + comments. However, it's completely free and sufficient for keyword-based sentiment analysis.

> [!NOTE]
> The Glassdoor rating extraction from Google snippets is heuristic — it may not always find a rating. The agent will gracefully return `null` if it can't extract one.
