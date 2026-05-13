"use client";

// ==============================================================
// CompanyScore — Landing Page
//
// Aesthetic: Editorial / Investigative Journalism
// Dark background, sharp contrast, typewriter energy.
// The UI feels like a Bloomberg terminal crossed with an
// investigative news front page — serious, data-driven, urgent.
// ==============================================================

import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";

// --------------------------------------------------------------
// TYPES
// --------------------------------------------------------------

import { useCompanyScoreStore } from "@/lib/store";

// --------------------------------------------------------------
// CONSTANTS
// --------------------------------------------------------------

const PLACEHOLDER_COMPANIES = [
  "Search any company…",
  "Try 'Byju's'…",
  "Try 'WeWork'…",
  "Try 'Zomato'…",
  "Try 'Theranos'…",
  "Try 'Paytm'…",
];

const STATS = [
  { value: "6", label: "Data sources" },
  { value: "45s", label: "Avg report time" },
  { value: "10", label: "Score dimensions" },
  { value: "100%", label: "No PR fluff" },
];

// --------------------------------------------------------------
// SCORE COLOR HELPER
// --------------------------------------------------------------

function scoreColor(score: number): string {
  if (score >= 7.5) return "#22c55e"; // green
  if (score >= 5.0) return "#f59e0b"; // amber
  if (score >= 3.0) return "#f97316"; // orange
  return "#ef4444"; // red
}

// --------------------------------------------------------------
// COMPONENT
// --------------------------------------------------------------

export default function LandingPage() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const recentReports = useCompanyScoreStore((s) => s.searchHistory);

  const [query, setQuery] = useState("");
  const [placeholder, setPlaceholder] = useState(PLACEHOLDER_COMPANIES[0]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [charIdx, setCharIdx] = useState(0);
  const [phIdx, setPhIdx] = useState(0);
  const [isDeleting, setIsDeleting] = useState(false);

  // ── Typewriter placeholder effect ──────────────────────────
  useEffect(() => {
    const target = PLACEHOLDER_COMPANIES[phIdx];
    let timer: ReturnType<typeof setTimeout>;

    if (!isDeleting && charIdx < target.length) {
      timer = setTimeout(() => setCharIdx((c) => c + 1), 60);
    } else if (!isDeleting && charIdx === target.length) {
      timer = setTimeout(() => setIsDeleting(true), 2000);
    } else if (isDeleting && charIdx > 0) {
      timer = setTimeout(() => setCharIdx((c) => c - 1), 35);
    } else if (isDeleting && charIdx === 0) {
      setIsDeleting(false);
      setPhIdx((i) => (i + 1) % PLACEHOLDER_COMPANIES.length);
    }

    return () => clearTimeout(timer);
  }, [charIdx, isDeleting, phIdx]);

  useEffect(() => {
    setPlaceholder(PLACEHOLDER_COMPANIES[phIdx].slice(0, charIdx));
  }, [charIdx, phIdx]);

  // ── Submit handler ──────────────────────────────────────────
  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = query.trim();
    if (!trimmed || isLoading) return;

    setIsLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyName: trimmed, region: "GLOBAL" }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error ?? "Search failed");
      }

      const data = await res.json();
      router.push(`/report/${data.reportId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setIsLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") handleSearch();
  };

  // ── Focus input on "/" key press ───────────────────────────
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement !== inputRef.current) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html: `
        @import url('https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;900&family=IBM+Plex+Mono:wght@400;500&family=DM+Sans:ital,wght@0,300;0,400;0,500;1,300&display=swap');

        :root {
          --bg:      #0a0a0b;
          --surface: #111113;
          --border:  #1f1f23;
          --border2: #2a2a2f;
          --text:    #e8e8ea;
          --muted:   #6b6b78;
          --accent:  #e8c547;
          --red:     #ef4444;
          --green:   #22c55e;
          --amber:   #f59e0b;
        }

        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

        body {
          background: var(--bg);
          color: var(--text);
          font-family: 'DM Sans', sans-serif;
          min-height: 100vh;
          overflow-x: hidden;
        }

        /* Noise texture overlay */
        body::before {
          content: '';
          position: fixed;
          inset: 0;
          background-image: url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)' opacity='0.04'/%3E%3C/svg%3E");
          pointer-events: none;
          z-index: 0;
        }

        .page-wrapper {
          position: relative;
          z-index: 1;
          min-height: 100vh;
          display: flex;
          flex-direction: column;
        }

        /* ── Header ── */
        .header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 20px 40px;
          border-bottom: 1px solid var(--border);
        }

        .logo {
          font-family: 'IBM Plex Mono', monospace;
          font-size: 13px;
          font-weight: 500;
          letter-spacing: 0.15em;
          text-transform: uppercase;
          color: var(--accent);
          text-decoration: none;
        }

        .header-nav {
          display: flex;
          align-items: center;
          gap: 32px;
          font-size: 13px;
          color: var(--muted);
        }

        .header-nav a {
          color: var(--muted);
          text-decoration: none;
          transition: color 0.15s;
        }
        .header-nav a:hover { color: var(--text); }

        .kbd {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 20px;
          height: 20px;
          border: 1px solid var(--border2);
          border-radius: 3px;
          font-family: 'IBM Plex Mono', monospace;
          font-size: 11px;
          color: var(--muted);
          background: var(--surface);
        }

        /* ── Hero ── */
        .hero {
          flex: 1;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          padding: 80px 24px 60px;
          text-align: center;
          position: relative;
        }

        /* Radial glow behind hero */
        .hero::before {
          content: '';
          position: absolute;
          top: 0;
          left: 50%;
          transform: translateX(-50%);
          width: 700px;
          height: 400px;
          background: radial-gradient(ellipse at center, rgba(232,197,71,0.06) 0%, transparent 70%);
          pointer-events: none;
        }

        .eyebrow {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          font-family: 'IBM Plex Mono', monospace;
          font-size: 11px;
          letter-spacing: 0.2em;
          text-transform: uppercase;
          color: var(--accent);
          border: 1px solid rgba(232,197,71,0.3);
          padding: 5px 14px;
          border-radius: 2px;
          margin-bottom: 36px;
          animation: fadeUp 0.6s ease both;
        }

        .eyebrow-dot {
          width: 6px;
          height: 6px;
          background: var(--accent);
          border-radius: 50%;
          animation: pulse 2s ease infinite;
        }

        @keyframes pulse {
          0%, 100% { opacity: 1; transform: scale(1);   }
          50%       { opacity: 0.4; transform: scale(0.8); }
        }

        .headline {
          font-family: 'Playfair Display', serif;
          font-size: clamp(44px, 7vw, 88px);
          font-weight: 900;
          line-height: 0.95;
          letter-spacing: -0.02em;
          margin-bottom: 28px;
          animation: fadeUp 0.6s ease 0.1s both;
          max-width: 900px;
        }

        .headline em {
          font-style: italic;
          color: var(--accent);
        }

        .subheadline {
          font-size: 17px;
          font-weight: 300;
          color: var(--muted);
          max-width: 520px;
          line-height: 1.65;
          margin-bottom: 52px;
          animation: fadeUp 0.6s ease 0.2s both;
        }

        .subheadline strong {
          color: var(--text);
          font-weight: 500;
        }

        /* ── Search Box ── */
        .search-wrapper {
          width: 100%;
          max-width: 640px;
          position: relative;
          animation: fadeUp 0.6s ease 0.3s both;
        }

        .search-box {
          display: flex;
          align-items: center;
          background: var(--surface);
          border: 1px solid var(--border2);
          border-radius: 4px;
          overflow: hidden;
          transition: border-color 0.2s, box-shadow 0.2s;
        }

        .search-box:focus-within {
          border-color: var(--accent);
          box-shadow: 0 0 0 3px rgba(232,197,71,0.1);
        }

        .search-icon {
          padding: 0 18px;
          color: var(--muted);
          flex-shrink: 0;
        }

        .search-input {
          flex: 1;
          background: transparent;
          border: none;
          outline: none;
          font-family: 'DM Sans', sans-serif;
          font-size: 16px;
          font-weight: 400;
          color: var(--text);
          padding: 18px 0;
          min-width: 0;
        }

        .search-input::placeholder { color: var(--muted); }

        .search-btn {
          margin: 8px;
          padding: 10px 24px;
          background: var(--accent);
          color: #0a0a0b;
          border: none;
          border-radius: 2px;
          font-family: 'IBM Plex Mono', monospace;
          font-size: 12px;
          font-weight: 500;
          letter-spacing: 0.1em;
          text-transform: uppercase;
          cursor: pointer;
          transition: opacity 0.15s, transform 0.1s;
          white-space: nowrap;
          flex-shrink: 0;
        }

        .search-btn:hover:not(:disabled)  { opacity: 0.88; }
        .search-btn:active:not(:disabled) { transform: scale(0.97); }
        .search-btn:disabled { opacity: 0.5; cursor: not-allowed; }

        .search-hint {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 6px;
          margin-top: 14px;
          font-size: 12px;
          color: var(--muted);
          font-family: 'IBM Plex Mono', monospace;
        }

        .error-msg {
          margin-top: 12px;
          font-size: 13px;
          color: var(--red);
          font-family: 'IBM Plex Mono', monospace;
        }

        /* ── Stats bar ── */
        .stats-bar {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 0;
          margin-top: 64px;
          border-top: 1px solid var(--border);
          border-bottom: 1px solid var(--border);
          animation: fadeUp 0.6s ease 0.4s both;
        }

        .stat-item {
          flex: 1;
          max-width: 160px;
          text-align: center;
          padding: 24px 16px;
          border-right: 1px solid var(--border);
        }
        .stat-item:last-child { border-right: none; }

        .stat-value {
          font-family: 'Playfair Display', serif;
          font-size: 32px;
          font-weight: 700;
          color: var(--accent);
          line-height: 1;
          margin-bottom: 6px;
        }

        .stat-label {
          font-size: 11px;
          color: var(--muted);
          letter-spacing: 0.1em;
          text-transform: uppercase;
          font-family: 'IBM Plex Mono', monospace;
        }

        /* ── Recent Searches ── */
        .recent-section {
          padding: 48px 40px;
          max-width: 900px;
          width: 100%;
          margin: 0 auto;
          animation: fadeUp 0.6s ease 0.5s both;
        }

        .section-label {
          font-family: 'IBM Plex Mono', monospace;
          font-size: 10px;
          letter-spacing: 0.25em;
          text-transform: uppercase;
          color: var(--muted);
          margin-bottom: 20px;
          display: flex;
          align-items: center;
          gap: 12px;
        }

        .section-label::after {
          content: '';
          flex: 1;
          height: 1px;
          background: var(--border);
        }

        .recent-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
          gap: 12px;
        }

        .recent-card {
          display: flex;
          align-items: center;
          justify-content: space-between;
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 3px;
          padding: 16px 20px;
          text-decoration: none;
          color: inherit;
          transition: border-color 0.15s, background 0.15s;
          cursor: pointer;
        }

        .recent-card:hover {
          border-color: var(--border2);
          background: #16161a;
        }

        .recent-name {
          font-size: 15px;
          font-weight: 500;
          color: var(--text);
        }

        .recent-score {
          font-family: 'IBM Plex Mono', monospace;
          font-size: 18px;
          font-weight: 500;
        }

        /* ── How it works ── */
        .how-section {
          padding: 48px 40px 80px;
          max-width: 900px;
          width: 100%;
          margin: 0 auto;
        }

        .how-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
          gap: 1px;
          background: var(--border);
          border: 1px solid var(--border);
        }

        .how-item {
          background: var(--bg);
          padding: 32px 28px;
        }

        .how-number {
          font-family: 'IBM Plex Mono', monospace;
          font-size: 11px;
          color: var(--muted);
          letter-spacing: 0.15em;
          margin-bottom: 16px;
        }

        .how-title {
          font-size: 15px;
          font-weight: 500;
          margin-bottom: 8px;
          color: var(--text);
        }

        .how-desc {
          font-size: 13px;
          color: var(--muted);
          line-height: 1.6;
        }

        /* ── Footer ── */
        .footer {
          border-top: 1px solid var(--border);
          padding: 20px 40px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          font-size: 12px;
          color: var(--muted);
          font-family: 'IBM Plex Mono', monospace;
        }

        /* ── Animations ── */
        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(16px); }
          to   { opacity: 1; transform: translateY(0);    }
        }

        .spin {
          display: inline-block;
          animation: spin 1s linear infinite;
        }
        @keyframes spin {
          from { transform: rotate(0deg); }
          to   { transform: rotate(360deg); }
        }

        @media (max-width: 600px) {
          .header { padding: 16px 20px; }
          .header-nav { display: none; }
          .hero { padding: 60px 20px 40px; }
          .recent-section, .how-section { padding: 32px 20px; }
          .footer { padding: 16px 20px; flex-direction: column; gap: 8px; text-align: center; }
          .stats-bar { flex-wrap: wrap; }
          .stat-item { border-right: none; border-bottom: 1px solid var(--border); }
        }
      `,
        }}
      />

      <div className="page-wrapper">
        {/* Header */}
        <header className="header">
          <Link href="/" className="logo">
            CompanyScore
          </Link>
          <nav className="header-nav">
            <a href="#">How it works</a>
            <a href="#">Pricing</a>
            <a href="#">API</a>
            <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
              Press <span className="kbd">/</span> to search
            </span>
          </nav>
        </header>

        {/* Hero */}
        <main className="hero">
          <div className="eyebrow">
            <span className="eyebrow-dot" />
            AI-powered company intelligence
          </div>

          <h1 className="headline">
            The truth about
            <br />
            any company, <em>fast.</em>
          </h1>

          <p className="subheadline">
            Search any company. Get a <strong>scored, source-backed report</strong> in under 45
            seconds — Reddit, Glassdoor, government registries, Layoffs.fyi, and more.{" "}
            <strong>No PR fluff.</strong>
          </p>

          {/* Search */}
          <div className="search-wrapper">
            <div className="search-box">
              <span className="search-icon">
                {isLoading ? (
                  <span className="spin" style={{ fontSize: 18 }}>
                    ⟳
                  </span>
                ) : (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <circle cx="11" cy="11" r="8" />
                    <path d="m21 21-4.35-4.35" />
                  </svg>
                )}
              </span>

              <input
                ref={inputRef}
                className="search-input"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={placeholder}
                disabled={isLoading}
                autoComplete="off"
                spellCheck={false}
              />

              <button
                className="search-btn"
                onClick={() => handleSearch()}
                disabled={isLoading || !query.trim()}
              >
                {isLoading ? "Searching…" : "Investigate →"}
              </button>
            </div>

            <div className="search-hint">
              <span>Free · 3 searches/day</span>
              <span style={{ opacity: 0.3 }}>·</span>
              <span>No account required</span>
            </div>

            {error && <div className="error-msg">⚠ {error}</div>}
          </div>

          {/* Stats bar */}
          <div className="stats-bar" style={{ width: "100%", maxWidth: 640 }}>
            {STATS.map((stat) => (
              <div className="stat-item" key={stat.label}>
                <div className="stat-value">{stat.value}</div>
                <div className="stat-label">{stat.label}</div>
              </div>
            ))}
          </div>
        </main>

        {/* Recent Searches */}
        <section className="recent-section">
          <div className="section-label">Recent reports</div>
          <div className="recent-grid">
            {recentReports.length > 0 ? (
              recentReports.map((item) => (
                <Link key={item.reportId} href={`/report/${item.reportId}`} className="recent-card">
                  <span className="recent-name">{item.companyName}</span>
                  <span className="recent-score" style={{ color: scoreColor(item.score ?? 0) }}>
                    {item.score != null ? item.score.toFixed(1) : "—"}
                  </span>
                </Link>
              ))
            ) : (
              <Link
                key="empty"
                href="#"
                className="recent-card"
                style={{ pointerEvents: "none", opacity: 0.6 }}
              >
                <span className="recent-name">No recent reports yet</span>
                <span className="recent-score" style={{ color: "#6b6b78" }}>
                  —
                </span>
              </Link>
            )}
          </div>
        </section>

        {/* How it works */}
        <section className="how-section">
          <div className="section-label">How it works</div>
          <div className="how-grid">
            {[
              {
                n: "01",
                title: "You type a company name",
                desc: "We disambiguate it against government registries and LinkedIn to make sure we're scoring the right entity.",
              },
              {
                n: "02",
                title: "6 agents run in parallel",
                desc: "Each agent independently checks a different source — Reddit, Glassdoor, MCA, Layoffs.fyi, Google News, LinkedIn Jobs.",
              },
              {
                n: "03",
                title: "AI synthesises the signal",
                desc: "Llama 3.3 70B weighs all signals against a rubric with hard rules — no registration = capped at 4/10, no exceptions.",
              },
              {
                n: "04",
                title: "You get the honest verdict",
                desc: "A single-page report with a composite score, red flags with sources, green flags, and a brutally honest AI verdict.",
              },
            ].map((step) => (
              <div className="how-item" key={step.n}>
                <div className="how-number">Step {step.n}</div>
                <div className="how-title">{step.title}</div>
                <div className="how-desc">{step.desc}</div>
              </div>
            ))}
          </div>
        </section>

        {/* Footer */}
        <footer className="footer">
          <span>© 2026 CompanyScore · For informational purposes only</span>
          <span>Not legal or financial advice</span>
        </footer>
      </div>
    </>
  );
}
