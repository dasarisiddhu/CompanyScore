"use client";

// ==============================================================
// CompanyScore — SearchBar Component
// apps/web/components/SearchBar.tsx
//
// Reusable search input — used on landing page and report page.
// Handles its own typewriter placeholder, loading state,
// and keyboard shortcut (/).
// ==============================================================

import { useState, useRef, useEffect, useCallback } from "react";

// --------------------------------------------------------------
// PROPS
// --------------------------------------------------------------

interface SearchBarProps {
  onSearch:       (companyName: string) => void | Promise<void>;
  isLoading?:     boolean;
  placeholder?:   string;
  autoFocus?:     boolean;
  /** Enable "/" keyboard shortcut to focus */
  keyboardShortcut?: boolean;
  size?:          "sm" | "md" | "lg";
  className?:     string;
}

// --------------------------------------------------------------
// TYPEWRITER PHRASES
// --------------------------------------------------------------

const TYPEWRITER_PHRASES = [
  "Search any company…",
  "Try 'Byju's'…",
  "Try 'WeWork India'…",
  "Try 'Zomato'…",
  "Try 'Theranos'…",
  "Try 'Paytm'…",
  "Try 'Infosys'…",
];

// --------------------------------------------------------------
// COMPONENT
// --------------------------------------------------------------

export function SearchBar({
  onSearch,
  isLoading     = false,
  placeholder,
  autoFocus     = false,
  keyboardShortcut = false,
  size          = "md",
  className     = "",
}: SearchBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const [query,        setQuery]        = useState("");
  const [error,        setError]        = useState<string | null>(null);
  const [phIdx,        setPhIdx]        = useState(0);
  const [charIdx,      setCharIdx]      = useState(0);
  const [isDeleting,   setIsDeleting]   = useState(false);
  const [displayPh,    setDisplayPh]    = useState("");

  // ── Typewriter effect (only when no custom placeholder) ────
  useEffect(() => {
    if (placeholder) return; // skip if caller supplies their own

    const target = TYPEWRITER_PHRASES[phIdx];
    let timer: ReturnType<typeof setTimeout>;

    if (!isDeleting && charIdx < target.length) {
      timer = setTimeout(() => setCharIdx((c) => c + 1), 58);
    } else if (!isDeleting && charIdx === target.length) {
      timer = setTimeout(() => setIsDeleting(true), 1800);
    } else if (isDeleting && charIdx > 0) {
      timer = setTimeout(() => setCharIdx((c) => c - 1), 32);
    } else {
      setIsDeleting(false);
      setPhIdx((i) => (i + 1) % TYPEWRITER_PHRASES.length);
    }

    setDisplayPh(target.slice(0, charIdx));
    return () => clearTimeout(timer);
  }, [charIdx, isDeleting, phIdx, placeholder]);

  // ── "/" shortcut ────────────────────────────────────────────
  useEffect(() => {
    if (!keyboardShortcut) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "/" && document.activeElement !== inputRef.current) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [keyboardShortcut]);

  // ── Auto focus ──────────────────────────────────────────────
  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  // ── Submit ──────────────────────────────────────────────────
  const handleSubmit = useCallback(async () => {
    const trimmed = query.trim();
    if (!trimmed || isLoading) return;
    setError(null);
    try {
      await onSearch(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    }
  }, [query, isLoading, onSearch]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") handleSubmit();
    if (e.key === "Escape") {
      setQuery("");
      inputRef.current?.blur();
    }
  };

  // ── Size presets ────────────────────────────────────────────
  const sizeStyles: Record<string, Record<string, string>> = {
    sm: { padding: "12px 0", fontSize: "14px", btnPadding: "6px 16px", btnFont: "11px" },
    md: { padding: "16px 0", fontSize: "15px", btnPadding: "8px 20px", btnFont: "12px" },
    lg: { padding: "18px 0", fontSize: "16px", btnPadding: "10px 24px", btnFont: "12px" },
  };
  const sz = sizeStyles[size];

  return (
    <>
      <style>{STYLES}</style>

      <div className={`sb-root ${className}`}>
        <div className={`sb-box ${isLoading ? "sb-box--loading" : ""}`}>
          {/* Icon */}
          <span className="sb-icon">
            {isLoading ? (
              <span className="sb-spinner" />
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.35-4.35" />
              </svg>
            )}
          </span>

          {/* Input */}
          <input
            ref={inputRef}
            className="sb-input"
            type="text"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setError(null); }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder ?? displayPh}
            disabled={isLoading}
            autoComplete="off"
            spellCheck={false}
            style={{ padding: sz.padding, fontSize: sz.fontSize }}
          />

          {/* Clear button — only when text present */}
          {query && !isLoading && (
            <button
              className="sb-clear"
              onClick={() => { setQuery(""); inputRef.current?.focus(); }}
              type="button"
              aria-label="Clear"
            >
              ×
            </button>
          )}

          {/* Submit */}
          <button
            className="sb-btn"
            onClick={handleSubmit}
            disabled={isLoading || !query.trim()}
            type="button"
            style={{ padding: sz.btnPadding, fontSize: sz.btnFont }}
          >
            {isLoading ? "Searching…" : "Investigate →"}
          </button>
        </div>

        {/* Hint row */}
        <div className="sb-meta">
          <span className="sb-hint">Free · 3 searches/day · No account required</span>
          {keyboardShortcut && (
            <span className="sb-shortcut">
              Press <kbd className="sb-kbd">/</kbd> to focus
            </span>
          )}
        </div>

        {/* Error */}
        {error && (
          <p className="sb-error">
            <span>⚠</span> {error}
          </p>
        )}
      </div>
    </>
  );
}

// --------------------------------------------------------------
// STYLES
// --------------------------------------------------------------

const STYLES = `
  .sb-root { width: 100%; }

  .sb-box {
    display: flex; align-items: center;
    background: #111113;
    border: 1px solid #2a2a2f;
    border-radius: 4px;
    overflow: hidden;
    transition: border-color 0.2s, box-shadow 0.2s;
  }
  .sb-box:focus-within {
    border-color: #e8c547;
    box-shadow: 0 0 0 3px rgba(232,197,71,0.1);
  }
  .sb-box--loading {
    border-color: rgba(232,197,71,0.3);
    animation: sb-pulse 1.6s ease infinite;
  }
  @keyframes sb-pulse {
    0%, 100% { box-shadow: 0 0 0 2px rgba(232,197,71,0.05); }
    50%       { box-shadow: 0 0 0 4px rgba(232,197,71,0.12); }
  }

  .sb-icon {
    padding: 0 16px; color: #6b6b78; flex-shrink: 0;
    display: flex; align-items: center;
  }

  .sb-spinner {
    width: 16px; height: 16px;
    border: 2px solid rgba(232,197,71,0.2);
    border-top-color: #e8c547;
    border-radius: 50%;
    animation: sb-spin 0.75s linear infinite;
    display: inline-block;
  }
  @keyframes sb-spin { to { transform: rotate(360deg); } }

  .sb-input {
    flex: 1; background: transparent; border: none; outline: none;
    font-family: 'DM Sans', system-ui, sans-serif;
    font-weight: 400; color: #e8e8ea; min-width: 0;
    caret-color: #e8c547;
  }
  .sb-input::placeholder { color: #6b6b78; }
  .sb-input:disabled     { opacity: 0.5; cursor: not-allowed; }

  .sb-clear {
    background: none; border: none; color: #6b6b78;
    font-size: 18px; line-height: 1; padding: 0 8px;
    cursor: pointer; transition: color 0.15s; flex-shrink: 0;
  }
  .sb-clear:hover { color: #e8e8ea; }

  .sb-btn {
    margin: 6px;
    background: #e8c547; color: #0a0a0b;
    border: none; border-radius: 2px;
    font-family: 'IBM Plex Mono', monospace;
    font-weight: 500; letter-spacing: 0.08em;
    text-transform: uppercase; cursor: pointer;
    transition: opacity 0.15s, transform 0.1s;
    white-space: nowrap; flex-shrink: 0;
  }
  .sb-btn:hover:not(:disabled)  { opacity: 0.88; }
  .sb-btn:active:not(:disabled) { transform: scale(0.97); }
  .sb-btn:disabled { opacity: 0.45; cursor: not-allowed; }

  .sb-meta {
    display: flex; justify-content: space-between; align-items: center;
    margin-top: 10px;
  }

  .sb-hint {
    font-family: 'IBM Plex Mono', monospace;
    font-size: 11px; color: #6b6b78;
  }

  .sb-shortcut {
    font-family: 'IBM Plex Mono', monospace;
    font-size: 11px; color: #6b6b78;
    display: flex; align-items: center; gap: 4px;
  }

  .sb-kbd {
    display: inline-flex; align-items: center; justify-content: center;
    width: 18px; height: 18px;
    border: 1px solid #2a2a2f; border-radius: 3px;
    background: #111113; font-size: 11px; color: #6b6b78;
  }

  .sb-error {
    margin-top: 10px;
    font-family: 'IBM Plex Mono', monospace;
    font-size: 12px; color: #ef4444;
    display: flex; align-items: center; gap: 6px;
  }
`;