import type { ApplyVerdict } from "@companyscore/shared-types";

const VERDICT_STYLES: Record<
  ApplyVerdict,
  { border: string; bg: string; text: string; label: string; glow?: string; pulse?: boolean }
> = {
  STRONG_YES: {
    border: "#4ade80",
    bg: "#166534",
    text: "#4ade80",
    label: "✅ STRONG YES — Safe to Apply",
  },
  YES: {
    border: "#86efac",
    bg: "#14532d",
    text: "#86efac",
    label: "✅ YES — Generally Safe",
  },
  CAUTION: {
    border: "#fbbf24",
    bg: "#713f12",
    text: "#fbbf24",
    label: "⚠️  CAUTION — Verify Before Applying",
  },
  NO: {
    border: "#f87171",
    bg: "#7f1d1d",
    text: "#f87171",
    label: "❌ NOT RECOMMENDED",
  },
  HARD_NO: {
    border: "#ff0000",
    bg: "#450a0a",
    text: "#ff0000",
    label: "🚨 DO NOT APPLY — High Risk",
    glow: "0 0 18px rgba(255,0,0,0.28)",
    pulse: true,
  },
};

export function ApplyVerdictBox(props: {
  verdict: ApplyVerdict;
  reasons: string[];
  warnings: string[];
}) {
  const styles = VERDICT_STYLES[props.verdict];

  return (
    <section>
      <style>{`
        @keyframes hardNoPulse {
          0%, 100% { box-shadow: ${styles.glow ?? "none"}; }
          50% { box-shadow: 0 0 26px rgba(255,0,0,0.42); }
        }
      `}</style>

      <div
        style={{
          background: "#0f0f16",
          border: `1px solid ${styles.border}40`,
          borderLeft: `4px solid ${styles.border}`,
          borderRadius: "12px",
          padding: "18px 18px",
          ...(styles.pulse ? { animation: "hardNoPulse 1.6s ease-in-out infinite" } : {}),
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <p
            style={{
              fontFamily: "'DM Mono', monospace",
              fontSize: "10px",
              letterSpacing: "0.2em",
              color: "#3a3a4a",
              textTransform: "uppercase",
              marginBottom: 10,
            }}
          >
            SHOULD YOU APPLY?
          </p>
        </div>

        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            padding: "10px 12px",
            borderRadius: "10px",
            border: `1px solid ${styles.border}55`,
            background: styles.bg,
            color: styles.text,
            fontFamily: "'DM Mono', monospace",
            fontSize: "12px",
            fontWeight: 700,
            letterSpacing: "0.04em",
            marginBottom: 14,
          }}
        >
          {styles.label}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
          {props.reasons.slice(0, 4).map((r, i) => (
            <div key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
              <span style={{ fontSize: 13, lineHeight: "18px", color: "#4ade80" }}>✅</span>
              <p style={{ fontSize: 13, color: "#c8c8d8", lineHeight: 1.5 }}>{r}</p>
            </div>
          ))}
        </div>

        <div>
          <p
            style={{
              fontFamily: "'DM Mono', monospace",
              fontSize: "10px",
              letterSpacing: "0.18em",
              color: "#ff8c42",
              textTransform: "uppercase",
              marginBottom: 8,
            }}
          >
            ⚠️ BEFORE YOU APPLY:
          </p>
          <ul style={{ marginLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
            {props.warnings.slice(0, 3).map((w, i) => (
              <li key={i} style={{ fontSize: 13, color: "#9a9aa5", lineHeight: 1.5 }}>
                {w}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

