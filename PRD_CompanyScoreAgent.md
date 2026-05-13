# PRD — CompanyScore AI Agent
**Version:** 1.0 | **Date:** May 2026 | **Status:** Draft

---

## 1. Executive Summary

CompanyScore is an AI-agent-powered web app that performs deep, multi-source research on any company and delivers a brutally honest, single-page report with a score out of 10. Target users: job seekers, freelancers, and employees evaluating whether a company is worth their time, trust, or career.

The agent autonomously scrapes Google, Reddit, LinkedIn, Quora, Glassdoor, government registries, and layoff trackers — synthesizes employee sentiment, hiring patterns, legitimacy signals, and public red/green flags — then generates a scored, cited report in real time.

---

## 2. Problem Statement

Job seekers waste weeks applying to companies that are:
- Fake or shell entities with no government registration
- Mass-layoff offenders that hide it in PR language
- Ghost-hiring (posting jobs with no intent to hire)
- Toxic cultures masked by polished LinkedIn pages

No single tool today cross-references user reviews + government data + hiring patterns + layoff history + legitimacy checks in one brutally honest output. Glassdoor alone shows curated reviews. LinkedIn is self-reported. Reddit has signal but requires manual digging.

**Gap:** No aggregated, AI-scored, honest company intelligence tool exists for individual job seekers.

---

## 3. Goals & Success Metrics

| Goal | Metric | Target |
|---|---|---|
| Fast report delivery | Time from input → full report | < 45 seconds |
| Source breadth | Unique sources per report | ≥ 6 |
| Score accuracy | User satisfaction with score fairness | > 80% thumbs up |
| Legitimacy detection | Fake/shell company caught rate | > 90% on test set |
| Engagement | Users run 2+ company searches per session | > 40% |

---

## 4. Target Users

**Primary:** Job seekers evaluating an offer or shortlisting companies
**Secondary:** Freelancers vetting potential clients
**Tertiary:** Recruiters doing reverse due diligence on competitors

**User pain point quote:**
> "I joined a startup that had 5-star Glassdoor reviews. 3 months later — mass layoff. I wish I'd known."

---

## 5. Agent Architecture Overview

```
USER INPUT: Company Name
        │
        ▼
┌─────────────────────────────┐
│       ORCHESTRATOR AGENT    │  ← decides which sub-agents to run in parallel
└────────────┬────────────────┘
             │
     ┌───────┼────────────────┬────────────────┬──────────────┐
     ▼       ▼                ▼                ▼              ▼
[Web Agent] [Social Agent] [Gov Agent]  [Hiring Agent] [Layoff Agent]
Google      Reddit          MCA/ROC      LinkedIn Jobs  Layoffs.fyi
News        Quora           SEC/Edgar    Indeed         Tracxn
Glassdoor   LinkedIn posts  Companies    Naukri         Crunchbase
Trustpilot  Twitter/X       House (UK)                 News sources
             │
             ▼
     ┌──────────────────────┐
     │  NLP ANALYSIS LAYER  │
     │  - Sentiment scoring │
     │  - Red flag NER      │
     │  - Pattern matching  │
     └──────────┬───────────┘
                ▼
     ┌──────────────────────┐
     │   SCORING ENGINE     │
     │   Claude Sonnet 4    │
     └──────────┬───────────┘
                ▼
     ┌──────────────────────┐
     │  REPORT RENDERER     │
     │  Single-page output  │
     └──────────────────────┘
```

---

## 6. Data Sources & Collection Strategy

### 6.1 Social / Review Sources

| Source | Data Points | Collection Method |
|---|---|---|
| **Reddit** | r/cscareerquestions, r/jobs, company-specific posts, upvoted complaints | Reddit API + keyword search |
| **Glassdoor** | Star ratings, pros/cons, CEO approval, interview difficulty | Apify actor or ScraperAPI |
| **Quora** | "Is [company] good to work at?" threads | Web scraping + Quora API |
| **LinkedIn** | Employee count trends, recent posts about layoffs, job posting volume | LinkedIn unofficial API / scraping |
| **Google** | News articles, recent coverage, blog posts | Google Search API / Custom Search |
| **Trustpilot / AmbitionBox** | Customer + employee reviews | Scraping |

### 6.2 Government / Legal Sources

| Source | Data Points | Region |
|---|---|---|
| MCA (Ministry of Corporate Affairs) | CIN, registration status, directors, filing history | India |
| ROC filings | Annual returns, financial filings | India |
| Companies House | UK incorporation status | UK |
| SEC Edgar | US filings, public disclosures | USA |
| State Registries | LLC / Corp status | USA |
| EPFO data (where public) | PF compliance = employment legitimacy indicator | India |

### 6.3 Hiring Intelligence

- Job posting **volume trends** (spikes = growth / drops = hiring freeze)
- **Ghost job detection**: same posting live > 90 days with no hires
- Technical vs non-technical role ratio
- Seniority distribution of open roles
- Whether roles match company's stated business (legitimacy signal)

### 6.4 Layoff Intelligence

- **Layoffs.fyi** — structured layoff data with dates, headcount, source
- **Tracxn / Crunchbase** — funding rounds + layoff correlation
- News articles mentioning "[company] layoffs", "[company] downsizing"
- LinkedIn mass-connection-drop patterns (proxy for headcount loss)

---

## 7. Scoring Engine — Rubric

Score is **out of 10**, computed by Claude with weighted sub-scores. Score is **brutally honest** — no rounding up for "potential."

### 7.1 Sub-Score Dimensions

| Dimension | Weight | What's Measured |
|---|---|---|
| **Legitimacy** | 20% | Government registration, filing currency, registered address match, director history |
| **Employee Sentiment** | 25% | Glassdoor avg, Reddit tone, Quora signal, recency-weighted |
| **Hiring Health** | 15% | Job posting trends, ghost job ratio, role-to-headcount fit |
| **Layoff Risk** | 20% | Recent layoffs, funding status, runway signals, mass-exit patterns |
| **Culture & Management** | 10% | CEO approval, management review themes, work-life themes |
| **Growth Trajectory** | 10% | Funding history, headcount growth, press coverage tone |

### 7.2 Scoring Logic Rules

- If **government registration not found** → score capped at 4/10, flagged as potential fake
- If **layoff in past 6 months** → automatic 2-point deduction
- If **Glassdoor < 2.5 stars** → floor deduction applied
- If **ghost hiring detected** (same JD live > 90 days) → red flag mandatory
- Score never inflated by PR/marketing language from company's own site
- Agent explicitly ignores company's own "About Us" / careers page copy

### 7.3 Brutally Honest Mandate

The system prompt explicitly instructs the LLM:
```
You are a brutally honest company analyst. You do NOT soften bad news.
You call out fake companies, toxic cultures, layoff machines, and ghost hirers directly.
You do not hedge with "may" or "might" when evidence is clear.
You write like a trusted friend who works in HR and has seen everything.
```

---

## 8. Output — Single Page Report

### 8.1 Report Sections

```
┌─────────────────────────────────────────────────┐
│  🏢 COMPANY NAME                [SCORE: 6.2/10] │
│  Industry | Location | Founded | Size           │
│  Registered: YES ✅ | Registration #: XXXXX     │
├─────────────────────────────────────────────────┤
│  📊 SCORE BREAKDOWN                             │
│  ████████░░ Legitimacy      8.5/10             │
│  █████░░░░░ Employee Sent.  5.1/10             │
│  ███░░░░░░░ Layoff Risk     3.2/10             │
│  ███████░░░ Hiring Health   7.0/10             │
│  ██████░░░░ Culture         6.0/10             │
│  ████████░░ Growth          7.5/10             │
├─────────────────────────────────────────────────┤
│  🚩 BIG RED FLAGS                              │
│  • Mass layoff — Feb 2025 (400 people, 18%)    │
│  • CEO approval 28% — lowest in sector        │
│  • 3 pending labour court cases               │
│  • Same engineering JD posted for 7 months   │
├─────────────────────────────────────────────────┤
│  ⚠️ RECENT RED FLAGS (Last 90 days)            │
│  • 12 Reddit posts about delayed salaries     │
│  • LinkedIn employee count dropped 9%         │
│  • Glassdoor rating dropped from 3.1 → 2.6   │
├─────────────────────────────────────────────────┤
│  ✅ GREEN FLAGS                                │
│  • Registered with MCA, filings current       │
│  • Series B funded — $40M (8 months ago)      │
│  • Strong engineering culture reviews         │
│  • Low interview ghosting reports             │
├─────────────────────────────────────────────────┤
│  🤖 AI VERDICT                                 │
│  "This company is in post-layoff recovery      │
│   mode. Salary delays on Reddit are recent     │
│   and consistent. If you have other options,   │
│   use them. If you're taking this role, get    │
│   offer terms in writing and confirm the       │
│   team hasn't been reorganized."              │
├─────────────────────────────────────────────────┤
│  📎 SOURCES (6 sources, 94 data points)        │
│  Reddit • Glassdoor • Layoffs.fyi • MCA       │
│  LinkedIn • Google News                        │
│  Last updated: May 1, 2026 14:32 IST          │
└─────────────────────────────────────────────────┘
```

### 8.2 UX Behavior

- **Single page, no pagination** — everything above the fold with scroll
- **Score meter** animates on load (builds credibility)
- **Sources count** shown (e.g. "94 data points, 6 sources") — builds trust
- **Share button** — shareable URL with cached report (24hr TTL)
- **Export PDF** — for offline reference
- **"Dig Deeper" section** — expandable raw data samples (Reddit quotes, exact Glassdoor excerpts)

---

## 9. Tech Stack

### 9.1 Frontend
- **Framework:** Next.js 15 (App Router)
- **Styling:** Tailwind CSS + shadcn/ui
- **Animation:** Framer Motion (score meter, card reveals)
- **State:** Zustand + React Query
- **Real-time updates:** Server-Sent Events (SSE) for streaming agent progress

### 9.2 Backend / Agent Layer
- **Runtime:** Node.js + Python hybrid
- **Agent orchestration:** LangGraph or CrewAI (multi-agent parallel execution)
- **LLM:** Claude Sonnet 4 (claude-sonnet-4-20250514) via Anthropic API
- **Web scraping:** Playwright (headless) + Apify actors for Glassdoor/Reddit
- **Search:** Google Custom Search API + SerpAPI fallback
- **Queue:** BullMQ (Redis-backed) for parallel agent tasks
- **Cache:** Redis (report TTL: 24hrs)

### 9.3 Data Layer
- **DB:** PostgreSQL (reports, user history, cached company data)
- **Search index:** Typesense (fast company name lookup / disambiguation)
- **Object storage:** R2 / S3 (exported PDFs)

### 9.4 Infrastructure
- **Hosting:** Vercel (frontend) + Railway / Fly.io (backend agents)
- **Proxy rotation:** Bright Data or Oxylabs (for scraping anti-bot bypass)
- **Monitoring:** Sentry + Posthog (analytics)

---

## 10. Agent Flow — Detailed

```
Step 1: INPUT VALIDATION
  - Normalize company name
  - Resolve ambiguity (e.g., "Infosys" → Infosys BPM vs Infosys Ltd)
  - Show disambiguation UI if > 1 match found

Step 2: PARALLEL AGENT SPAWN (all run simultaneously)
  Agent A: Web/News  → Google search, news scrape
  Agent B: Social    → Reddit API, Quora scrape, LinkedIn posts
  Agent C: Reviews   → Glassdoor, Ambitionbox, Trustpilot
  Agent D: Gov       → MCA lookup, ROC check, Companies House
  Agent E: Hiring    → LinkedIn Jobs, Indeed, Naukri job count
  Agent F: Layoffs   → Layoffs.fyi, news, LinkedIn headcount delta

Step 3: DATA NORMALIZATION
  - Deduplicate signals
  - Weight by recency (last 30d → 3x, 31-90d → 2x, 90d+ → 1x)
  - Flag conflicting signals for LLM to adjudicate

Step 4: LLM SYNTHESIS (Claude Sonnet 4)
  - Compute sub-scores
  - Generate red flags list (ordered by severity)
  - Generate green flags list
  - Write AI verdict paragraph
  - Assign final composite score

Step 5: RENDER + CACHE
  - Render report to frontend
  - Cache for 24hrs
  - Store in DB with source metadata
```

---

## 11. Company Legitimacy Check — Deep Dive

This is a key differentiator. Many tools skip this entirely.

**Checks performed:**
1. **MCA / ROC lookup** — CIN exists? Status Active? Directors match public info?
2. **EPFO indicator** — PF filing = real employer with real employees
3. **GST registration** — cross-reference GST number if available
4. **Domain age** — new domain + big claims = red flag
5. **Address verification** — registered address vs Google Maps reality
6. **Director history** — same directors in previously flagged companies?
7. **LinkedIn employee count vs claimed headcount** — >50% gap = flag
8. **Role-business fit** — hiring 50 "sales executives" but claiming to be a "deep tech AI company" = mismatch flag

**Output:** `VERIFIED ✅`, `UNVERIFIED ⚠️`, or `LIKELY FAKE 🚨`

---

## 12. Layoff & Recruitment Structure Analysis

### Layoff signals:
- Sudden job posting pause after active posting period
- LinkedIn headcount drop > 8% in 90 days
- Glassdoor review spike (employees leaving reviews when laid off)
- News coverage (parsed from headlines, not just PR releases)
- Layoffs.fyi structured record

### Recruitment structure signals:
- **Technical role ratio** — healthy tech company: ≥ 30% tech roles
- **Hiring freeze detection** — 0 open roles despite "growth stage" claim
- **Ghost job detection** — same JD open > 90 days with no progress
- **Offer ghosting rate** — Reddit/Quora posts about post-interview silence
- **Interview process quality** — Glassdoor interview ratings + comments

---

## 13. Edge Cases & Handling

| Scenario | Handling |
|---|---|
| Company not found anywhere | Report: "Insufficient data — possible new/unknown entity. Legitimacy unverifiable." Score: N/A |
| Company name is very common (e.g. "Apex Solutions") | Disambiguation UI — select by city, industry, size |
| Company actively suppresses reviews (legal threats to Glassdoor) | Note: "Low review volume may indicate active suppression. Treat limited data as signal." |
| Startup < 1 year old | Modified rubric — legitimacy weighted higher, employee reviews N/A |
| Large conglomerate (Tata, Infosys) | Report scoped to specific division/entity searched |
| Indian company with no English coverage | Agent queries Hindi sources, MCA database primary |

---

## 14. Monetization

| Tier | Price | Limits |
|---|---|---|
| **Free** | ₹0 / $0 | 3 searches/day, no PDF export, no source drill-down |
| **Pro** | ₹299/mo ($4/mo) | Unlimited searches, PDF export, full source data, history |
| **Team** | ₹999/mo ($12/mo) | 5 seats, API access, bulk batch search (CSV upload) |
| **API** | Pay-per-use | $0.10/report via REST API for B2B integrations |

**B2B use case:** HR platforms, ATS tools, job boards embedding CompanyScore widget.

---

## 15. Legal & Ethical Guardrails

- **No defamation:** AI verdict uses evidence-based language, not opinion
- **Source citation mandatory:** Every red flag linked to a source
- **ToS compliance:** Use official APIs where available (Reddit API, Google CSE). Scraping only publicly accessible pages
- **No PII:** Agent never stores individual employee names from reviews
- **Right to context:** Companies can submit a verified rebuttal (shown below verdict, clearly labeled "Company Response")
- **Data freshness label:** Every report shows "Last updated" timestamp
- **Disclaimer:** "CompanyScore is for informational purposes. Not legal or financial advice."

---

## 16. MVP Scope (Phase 1)

**Build in 6–8 weeks:**

- [x] Company name input + disambiguation
- [x] Google News + Reddit search (via APIs)
- [x] MCA legitimacy check (India-first)
- [x] Glassdoor review aggregation (Apify actor)
- [x] Layoffs.fyi integration
- [x] Claude scoring engine + verdict generation
- [x] Single-page report UI (Next.js)
- [x] Share link (cached report)
- [x] 3 free searches/day (rate limiting)

**Phase 2 (weeks 9–16):**
- LinkedIn job scraping + hiring health
- Quora + AmbitionBox
- PDF export
- Pro/Team tier billing (Stripe)
- Company rebuttal system

**Phase 3 (weeks 17–24):**
- API product
- B2B widget
- Email alerts ("Get notified if [company] score drops")
- Comparison mode (Company A vs Company B)

---

## 17. Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Scraping blocked (Glassdoor anti-bot) | High | Proxy rotation, Apify actors, rate limiting, fallback to other sources |
| LLM hallucination in verdict | High | Every claim must cite specific source. Verdict tagged as "AI-generated, verify independently." |
| Legal action from scored company | Medium | Evidence-based language only. Factual claims. Source links. Disclaimer. Moderation layer |
| Data staleness giving wrong score | Medium | 24hr report TTL. Freshness indicator prominent. Agent re-runs on demand |
| Company name disambiguation fails | Medium | Manual correction UI. User can specify CIN or website to anchor search |
| Reddit API rate limits | Low | Cache Reddit data per company per 6hrs. Fallback to web search |

---

## 18. KPIs — Launch Targets (Month 3)

- **MAU:** 10,000 unique users
- **Reports generated:** 50,000
- **Avg session:** 2.3 company searches
- **Pro conversion:** 5% of MAU
- **NPS:** > 45
- **Avg report generation time:** < 40 seconds
- **Legitimacy check accuracy:** > 90% (manual audit sample)

---

## 19. Open Questions (For Team Discussion)

1. **Quora API access** — limited. Scraping viable? Or drop Quora from MVP?
2. **LinkedIn scraping** — ToS risk. Use LinkedIn unofficial API or skip to Phase 2?
3. **India vs global launch** — MCA check is India-specific. Phase 1 India-only or build Companies House (UK) + SEC (US) from day 1?
4. **Score explainability** — show sub-score breakdown by default or hidden behind toggle?
5. **Company rebuttal** — manual moderation needed. Do we have bandwidth in MVP?
6. **Glassdoor ToS** — use Apify (ToS risk on our side) or license official Glassdoor API (cost)?

---

*Built for job seekers who deserve the truth before they sign the offer letter.*
