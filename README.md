# 🏢 CompanyScore AI Agent

> **Brutally honest company intelligence for job seekers, freelancers, and recruiters.**  
> Search any company → get an AI-scored, multi-source, single-page report in under 45 seconds.

---

## 📌 What is CompanyScore?

CompanyScore is an AI-agent-powered web app that autonomously researches any company across 6+ independent data sources — Reddit, Glassdoor, government registries, layoff trackers, LinkedIn, and Google News — and produces a single-page report with a **composite score out of 10**.

No PR fluff. No curated reviews. Just the truth.

---

## 🎯 Who Is This For?

| User | Use Case |
|---|---|
| **Job seekers** | Evaluate a company before accepting an offer |
| **Freelancers** | Vet a potential client before signing a contract |
| **Recruiters** | Reverse due diligence on competitors |

---

## ✨ Key Features

- 🤖 **Multi-agent parallel research** — 6 specialized sub-agents run simultaneously
- 🏛️ **Government legitimacy check** — MCA (India), Companies House (UK), SEC Edgar (US)
- 📉 **Layoff risk scoring** — Cross-referenced from Layoffs.fyi, news, LinkedIn headcount delta
- 👻 **Ghost job detection** — Same JD posted > 90 days = red flag
- 🧠 **Claude Sonnet 4 synthesis** — Weighted sub-score engine + AI verdict
- 📊 **Animated score report** — Single page, shareable URL, exportable PDF
- ⚡ **Real-time streaming** — SSE-powered live progress as agents return data
- 🔐 **Rate limiting** — 3 free searches/day, Pro/Team tiers for power users

---

## 🏗️ Architecture Overview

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

## 📂 Project Structure

```
companyscore/
├── apps/
│   ├── web/                        # Next.js 15 frontend
│   │   ├── app/
│   │   │   ├── page.tsx            # Landing + search input
│   │   │   ├── report/[id]/        # Report page (SSE-powered)
│   │   │   └── api/
│   │   │       ├── search/         # Trigger agent run
│   │   │       └── report/[id]/    # Fetch cached report
│   │   ├── components/
│   │   │   ├── SearchBar.tsx
│   │   │   ├── ReportCard.tsx
│   │   │   ├── ScoreMeter.tsx
│   │   │   ├── FlagList.tsx
│   │   │   └── SourceBadges.tsx
│   │   └── lib/
│   │       ├── store.ts            # Zustand state
│   │       └── api.ts              # React Query hooks
│   │
│   └── agent/                      # Node.js + Python agent backend
│       ├── orchestrator/
│       │   └── index.ts            # LangGraph orchestrator
│       ├── agents/
│       │   ├── webAgent.ts         # Google News + Glassdoor
│       │   ├── socialAgent.ts      # Reddit + Quora
│       │   ├── govAgent.ts         # MCA / Companies House / SEC
│       │   ├── hiringAgent.ts      # LinkedIn Jobs / Indeed / Naukri
│       │   └── layoffAgent.ts      # Layoffs.fyi + news
│       ├── scoring/
│       │   ├── engine.ts           # Claude Sonnet 4 scoring
│       │   └── rubric.ts           # Weighted sub-score config
│       ├── nlp/
│       │   └── analyzer.py         # Sentiment + red flag NER (Python)
│       ├── queue/
│       │   └── bullmq.ts           # BullMQ job queue (Redis)
│       └── cache/
│           └── redis.ts            # Report TTL cache (24hrs)
│
├── packages/
│   ├── shared-types/               # TypeScript interfaces shared across apps
│   └── config/                     # Shared ESLint, Tailwind, TS config
│
├── infra/
│   ├── docker-compose.yml          # Local dev: Postgres + Redis + Typesense
│   └── railway/                    # Railway deployment config
│
├── .env.example
├── turbo.json                      # Turborepo pipeline
├── package.json
└── README.md
```

---

## 🧪 Scoring Rubric

| Dimension | Weight | Key Signals |
|---|---|---|
| **Legitimacy** | 20% | Government registration, active filing, director history |
| **Employee Sentiment** | 25% | Glassdoor avg, Reddit tone, Quora signal (recency-weighted) |
| **Hiring Health** | 15% | Job posting trends, ghost job ratio, role-business fit |
| **Layoff Risk** | 20% | Recent layoffs, funding runway, LinkedIn headcount delta |
| **Culture & Management** | 10% | CEO approval, work-life themes, management review patterns |
| **Growth Trajectory** | 10% | Funding history, headcount growth, press coverage tone |

### Hard Rules
- Government registration not found → **score capped at 4/10**, flagged as potential fake
- Layoff in past 6 months → **automatic -2 point deduction**
- Glassdoor < 2.5 stars → **floor deduction applied**
- Ghost hiring detected → **red flag mandatory**

---

## 🛠️ Tech Stack

### Frontend
| Tool | Purpose |
|---|---|
| Next.js 15 (App Router) | Framework |
| Tailwind CSS + shadcn/ui | Styling & components |
| Framer Motion | Score meter animation, card reveals |
| Zustand | Client state management |
| React Query | Server state & caching |
| Server-Sent Events (SSE) | Real-time agent progress streaming |

### Backend / Agent Layer
| Tool | Purpose |
|---|---|
| Node.js | API server + orchestration runtime |
| Python | NLP sentiment analysis layer |
| LangGraph / CrewAI | Multi-agent parallel execution |
| Gemini API free tier | Scoring engine + verdict generation |
| Playwright | Headless scraping (anti-bot bypass) |
| Apify actors | Optional Glassdoor structured scraping |
| Wikidata + Google News RSS | Free company lookup + news signals |
| BullMQ + Redis | Parallel agent job queue |

### Data Layer
| Tool | Purpose |
|---|---|
| PostgreSQL | Reports, user history, company metadata |
| Redis | Report cache (24hr TTL) |
| Typesense | Fast company name lookup + disambiguation |
| R2 / S3 | Exported PDF storage |

### Infrastructure
| Tool | Purpose |
|---|---|
| Vercel | Frontend hosting |
| Railway / Fly.io | Agent backend hosting |
| Bright Data / Oxylabs | Proxy rotation for scraping |
| Sentry | Error monitoring |
| PostHog | Product analytics |

---

## 🚀 Getting Started

### Prerequisites

- Node.js 20+
- Python 3.11+
- Docker & Docker Compose
- Gemini API key from Google AI Studio (free tier)
- Reddit API credentials are optional for Reddit sentiment
- Apify, Groq, Crunchbase, and other paid/provider keys are optional

### 1. Clone & Install

```bash
git clone https://github.com/your-org/companyscore.git
cd companyscore
npm install
```

### 2. Set Up Environment Variables

```bash
cp .env.example .env
```

Fill in your `.env`:

```env
# Free LLM scoring
GEMINI_API_KEY=...

# Optional Reddit free/approved API access
REDDIT_CLIENT_ID=...
REDDIT_CLIENT_SECRET=...

# Database
DATABASE_URL=postgresql://postgres:password@localhost:5432/companyscore

# Redis
REDIS_URL=redis://localhost:6379

# Typesense
TYPESENSE_HOST=localhost
TYPESENSE_PORT=8108
TYPESENSE_API_KEY=local-dev-key
```

Free-only mode leaves `GOOGLE_API_KEY`, `GOOGLE_CSE_ID`, `APIFY_TOKEN`,
`CRUNCHBASE_API_KEY`, and paid proxy keys blank. Company lookup uses Wikidata,
news uses Google News RSS, and scoring uses Gemini.

### 3. Start Local Infrastructure

```bash
docker-compose up -d
# Starts: PostgreSQL, Redis, Typesense
```

### 4. Run Database Migrations

```bash
cd apps/agent
npm run db:migrate
```

### 5. Start the Dev Servers

```bash
# From project root — starts both web + agent in parallel
npm run dev
```

- Web: `http://localhost:3000`
- Agent API: `http://localhost:4000`

---

## 📊 Report Output Format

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
├─────────────────────────────────────────────────┤
│  ✅ GREEN FLAGS                                │
│  • Registered with MCA, filings current       │
│  • Series B funded — $40M (8 months ago)      │
├─────────────────────────────────────────────────┤
│  🤖 AI VERDICT                                 │
│  "This company is in post-layoff recovery      │
│   mode. If you have other options, use them."  │
├─────────────────────────────────────────────────┤
│  📎 SOURCES (6 sources, 94 data points)        │
│  Reddit • Glassdoor • Layoffs.fyi • MCA       │
│  Last updated: May 1, 2026 14:32 IST          │
└─────────────────────────────────────────────────┘
```

---

## 💰 Pricing Tiers

| Tier | Price | Limits |
|---|---|---|
| **Free** | ₹0 / $0 | 3 searches/day, no PDF export |
| **Pro** | ₹299/mo ($4/mo) | Unlimited searches, PDF export, full source data |
| **Team** | ₹999/mo ($12/mo) | 5 seats, API access, bulk CSV search |
| **API** | $0.10/report | REST API for B2B integrations |

---

## 🗺️ Roadmap

### Phase 1 — MVP (Weeks 1–8)
- [x] Company name input + disambiguation UI
- [x] Google News + Reddit search (APIs)
- [x] MCA legitimacy check (India-first)
- [x] Glassdoor review aggregation (Apify)
- [x] Layoffs.fyi integration
- [x] Claude scoring engine + verdict generation
- [x] Single-page report UI (Next.js)
- [x] Shareable cached report link
- [x] 3 free searches/day rate limiting

### Phase 2 (Weeks 9–16)
- [ ] LinkedIn job scraping + hiring health module
- [ ] Quora + AmbitionBox sources
- [ ] PDF export
- [ ] Pro/Team billing via Stripe
- [ ] Company rebuttal system

### Phase 3 (Weeks 17–24)
- [ ] REST API product
- [ ] B2B embeddable widget
- [ ] Email alerts on score drops
- [ ] Company A vs Company B comparison mode

---

## ⚖️ Legal & Ethical Guardrails

- **No defamation** — All verdicts use evidence-based language only
- **Source citation mandatory** — Every red flag linked to a verifiable source
- **No PII stored** — Individual employee names from reviews are never persisted
- **ToS compliance** — Official APIs used where available; only public pages scraped
- **Right to context** — Companies may submit a verified rebuttal (clearly labeled)
- **Disclaimer** — *CompanyScore is for informational purposes only. Not legal or financial advice.*

---

## 🤝 Contributing

1. Fork the repo
2. Create a feature branch: `git checkout -b feature/my-feature`
3. Commit: `git commit -m 'feat: add my feature'`
4. Push: `git push origin feature/my-feature`
5. Open a Pull Request

Please follow the existing code style and add tests for new agent logic.

---

## 📄 License

MIT — see [LICENSE](./LICENSE) for details.

---

*Built for job seekers who deserve the truth before they sign the offer letter.*
