"use client";

// =============================================================================
// ScoreMeter — Animated Company Score Meter
//
// Aesthetic: Dark editorial / Bloomberg terminal
// - Radial arc gauge with animated fill
// - Color shifts: red (0-3) → amber (3-6) → yellow-green (6-8) → acid yellow (8-10)
// - Micro-details: tick marks, glow ring, pulsing label
// =============================================================================

import { useEffect, useRef, useState } from "react";
import { ScoreBreakdown } from "@companyscore/shared-types";

// ─── Props ────────────────────────────────────────────────────────────────────

interface ScoreMeterProps {
  score: number; // 0.0 – 10.0
  breakdown?: ScoreBreakdown;
  size?: "sm" | "md" | "lg";
  animate?: boolean;
  showBreakdown?: boolean;
  className?: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getScoreColor(score: number): string {
  if (score < 3) return "#ff4d4f"; // danger red
  if (score < 5) return "#ff8c42"; // amber
  if (score < 7) return "#ffd166"; // warm yellow
  if (score < 8.5) return "#c9f97e"; // lime
  return "#e8ff47"; // acid yellow (perfect score)
}

function getScoreLabel(score: number): string {
  if (score < 3) return "HIGH RISK";
  if (score < 5) return "CONCERNING";
  if (score < 6.5) return "MIXED";
  if (score < 8) return "DECENT";
  if (score < 9) return "TRUSTWORTHY";
  return "EXCELLENT";
}

function getArcPath(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number
): string {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const x1 = cx + r * Math.cos(toRad(startAngle));
  const y1 = cy + r * Math.sin(toRad(startAngle));
  const x2 = cx + r * Math.cos(toRad(endAngle));
  const y2 = cy + r * Math.sin(toRad(endAngle));
  const largeArc = endAngle - startAngle > 180 ? 1 : 0;
  return `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2}`;
}

// ─── Dimension Bar ────────────────────────────────────────────────────────────

interface DimBarProps {
  label: string;
  value: number;
  weight: number;
  color: string;
  delay: number;
}

function DimBar({ label, value, weight, color, delay }: DimBarProps) {
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => setWidth((value / 10) * 100), delay);
    return () => clearTimeout(t);
  }, [value, delay]);

  return (
    <div style={{ marginBottom: "10px" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "4px",
        }}
      >
        <span
          style={{
            fontFamily: "'DM Mono', monospace",
            fontSize: "10px",
            letterSpacing: "0.08em",
            color: "#8a8a9a",
            textTransform: "uppercase",
          }}
        >
          {label}
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span
            style={{
              fontFamily: "'DM Mono', monospace",
              fontSize: "9px",
              color: "#555568",
              letterSpacing: "0.05em",
            }}
          >
            ×{weight}
          </span>
          <span
            style={{
              fontFamily: "'DM Mono', monospace",
              fontSize: "11px",
              color,
              fontWeight: 600,
            }}
          >
            {value.toFixed(1)}
          </span>
        </div>
      </div>
      <div
        style={{
          height: "3px",
          background: "#1c1c26",
          borderRadius: "2px",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            height: "100%",
            width: `${width}%`,
            background: color,
            borderRadius: "2px",
            transition: `width 0.8s cubic-bezier(0.16, 1, 0.3, 1) ${delay}ms`,
            boxShadow: `0 0 6px ${color}60`,
          }}
        />
      </div>
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

const SIZES = {
  sm: { svgSize: 120, r: 46, strokeW: 6, fontSize: 28, subFontSize: 10 },
  md: { svgSize: 180, r: 70, strokeW: 8, fontSize: 42, subFontSize: 12 },
  lg: { svgSize: 240, r: 96, strokeW: 10, fontSize: 56, subFontSize: 14 },
};

// Arc goes from 135° (bottom-left) to 45° (bottom-right) = 270° sweep
const START_DEG = 135;
const END_DEG = 405; // 135 + 270

export function ScoreMeter({
  score,
  breakdown,
  size = "md",
  animate = true,
  showBreakdown = true,
  className = "",
}: ScoreMeterProps) {
  const { svgSize, r, strokeW, fontSize, subFontSize } = SIZES[size];
  const cx = svgSize / 2;
  const cy = svgSize / 2;
  const color = getScoreColor(score);
  const label = getScoreLabel(score);

  // Animated score count-up
  const [displayScore, setDisplayScore] = useState(animate ? 0 : score);
  const [arcProgress, setArcProgress] = useState(animate ? 0 : score);
  const raf = useRef<number | null>(null);

  useEffect(() => {
    if (!animate) {
      setDisplayScore(score);
      setArcProgress(score);
      return;
    }

    const duration = 1400;
    const start = performance.now();

    const tick = (now: number) => {
      const elapsed = now - start;
      const t = Math.min(elapsed / duration, 1);
      // ease out expo
      const eased = t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
      const current = eased * score;
      setDisplayScore(current);
      setArcProgress(current);
      if (t < 1) raf.current = requestAnimationFrame(tick);
    };

    const delay = setTimeout(() => {
      raf.current = requestAnimationFrame(tick);
    }, 300);

    return () => {
      clearTimeout(delay);
      if (raf.current) cancelAnimationFrame(raf.current);
    };
  }, [score, animate]);

  // Arc geometry
  const fillAngle = START_DEG + (arcProgress / 10) * 270;
  const trackPath = getArcPath(cx, cy, r, START_DEG, END_DEG);
  const fillPath =
    arcProgress > 0 ? getArcPath(cx, cy, r, START_DEG, Math.min(fillAngle, END_DEG - 0.01)) : "";

  // Tick marks (10 segments = 0..10)
  const ticks = Array.from({ length: 11 }, (_, i) => {
    const angle = START_DEG + (i / 10) * 270;
    const rad = (angle * Math.PI) / 180;
    const inner = r - strokeW / 2 - 4;
    const outer = r + strokeW / 2 + 2;
    const x1 = cx + inner * Math.cos(rad);
    const y1 = cy + inner * Math.sin(rad);
    const x2 = cx + outer * Math.cos(rad);
    const y2 = cy + outer * Math.sin(rad);
    const isMajor = i % 5 === 0;
    return { x1, y1, x2, y2, isMajor, i };
  });

  // Needle tip dot
  const needleAngle = START_DEG + (arcProgress / 10) * 270;
  const needleRad = (needleAngle * Math.PI) / 180;
  const needleX = cx + r * Math.cos(needleRad);
  const needleY = cy + r * Math.sin(needleRad);

  const dimensions = breakdown
    ? [
        {
          label: "Legitimacy",
          value: breakdown.legitimacy.rawScore,
          weight: breakdown.legitimacy.weight,
        },
        {
          label: "Employee Sentiment",
          value: breakdown.employeeSentiment.rawScore,
          weight: breakdown.employeeSentiment.weight,
        },
        {
          label: "Hiring Health",
          value: breakdown.hiringHealth.rawScore,
          weight: breakdown.hiringHealth.weight,
        },
        {
          label: "Culture",
          value: breakdown.cultureAndManagement.rawScore,
          weight: breakdown.cultureAndManagement.weight,
        },
        {
          label: "Layoff Risk",
          value: breakdown.layoffRisk.rawScore,
          weight: breakdown.layoffRisk.weight,
        },
        {
          label: "Growth",
          value: breakdown.growthTrajectory.rawScore,
          weight: breakdown.growthTrajectory.weight,
        },
      ]
    : [];

  return (
    <div
      className={className}
      style={{
        display: "inline-flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "24px",
        fontFamily: "inherit",
      }}
    >
      {/* ── Gauge SVG ── */}
      <div style={{ position: "relative" }}>
        {/* Outer glow ring */}
        <div
          style={{
            position: "absolute",
            inset: -8,
            borderRadius: "50%",
            background: `radial-gradient(circle, ${color}18 0%, transparent 70%)`,
            pointerEvents: "none",
            transition: "background 0.6s ease",
          }}
        />

        <svg
          width={svgSize}
          height={svgSize}
          viewBox={`0 0 ${svgSize} ${svgSize}`}
          overflow="visible"
        >
          <defs>
            {/* Glowing arc gradient */}
            <linearGradient id="arcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor={color} stopOpacity="0.6" />
              <stop offset="100%" stopColor={color} stopOpacity="1" />
            </linearGradient>

            {/* Arc glow filter */}
            <filter id="arcGlow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur in="SourceGraphic" stdDeviation="3" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>

            {/* Needle glow */}
            <filter id="dotGlow" x="-100%" y="-100%" width="300%" height="300%">
              <feGaussianBlur in="SourceGraphic" stdDeviation="4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Track arc */}
          <path
            d={trackPath}
            fill="none"
            stroke="#1c1c26"
            strokeWidth={strokeW}
            strokeLinecap="round"
          />

          {/* Tick marks */}
          {ticks.map((t) => (
            <line
              key={t.i}
              x1={t.x1}
              y1={t.y1}
              x2={t.x2}
              y2={t.y2}
              stroke={t.isMajor ? "#3a3a4a" : "#252530"}
              strokeWidth={t.isMajor ? 1.5 : 1}
            />
          ))}

          {/* Filled arc (glow copy — blur layer) */}
          {fillPath && (
            <path
              d={fillPath}
              fill="none"
              stroke={color}
              strokeWidth={strokeW + 6}
              strokeLinecap="round"
              opacity={0.2}
            />
          )}

          {/* Filled arc */}
          {fillPath && (
            <path
              d={fillPath}
              fill="none"
              stroke="url(#arcGrad)"
              strokeWidth={strokeW}
              strokeLinecap="round"
              filter="url(#arcGlow)"
              style={{ transition: "stroke 0.6s ease" }}
            />
          )}

          {/* Needle dot */}
          {arcProgress > 0 && (
            <>
              <circle
                cx={needleX}
                cy={needleY}
                r={strokeW / 2 + 2}
                fill={color}
                filter="url(#dotGlow)"
                style={{ transition: "fill 0.6s ease" }}
              />
              <circle
                cx={needleX}
                cy={needleY}
                r={strokeW / 2 - 1}
                fill="#0a0a0b"
              />
            </>
          )}

          {/* Score text */}
          <text
            x={cx}
            y={cy + 8}
            textAnchor="middle"
            dominantBaseline="middle"
            fill={color}
            fontSize={fontSize}
            fontFamily="'DM Mono', monospace"
            fontWeight="700"
            letterSpacing="-1"
            style={{ transition: "fill 0.6s ease" }}
          >
            {displayScore.toFixed(1)}
          </text>

          {/* /10 label */}
          <text
            x={cx}
            y={cy + fontSize / 2 + subFontSize + 2}
            textAnchor="middle"
            fill="#3a3a4a"
            fontSize={subFontSize - 1}
            fontFamily="'DM Mono', monospace"
            letterSpacing="0.05em"
          >
            / 10
          </text>

          {/* Score label */}
          <text
            x={cx}
            y={cy - fontSize / 2 - subFontSize}
            textAnchor="middle"
            fill={color}
            fontSize={subFontSize}
            fontFamily="'DM Mono', monospace"
            fontWeight="600"
            letterSpacing="0.15em"
            style={{ transition: "fill 0.6s ease" }}
          >
            {label}
          </text>

          {/* Min / Max labels */}
          <text
            x={cx - r + strokeW}
            y={cy + r * 0.55}
            textAnchor="middle"
            fill="#3a3a4a"
            fontSize={subFontSize - 3}
            fontFamily="'DM Mono', monospace"
          >
            0
          </text>
          <text
            x={cx + r - strokeW}
            y={cy + r * 0.55}
            textAnchor="middle"
            fill="#3a3a4a"
            fontSize={subFontSize - 3}
            fontFamily="'DM Mono', monospace"
          >
            10
          </text>
        </svg>
      </div>

      {/* ── Breakdown bars ── */}
      {showBreakdown && dimensions.length > 0 && (
        <div
          style={{
            width: "100%",
            minWidth: size === "sm" ? 200 : size === "md" ? 260 : 320,
            background: "#0f0f16",
            border: "1px solid #1c1c26",
            borderRadius: "12px",
            padding: "16px 18px",
          }}
        >
          <p
            style={{
              fontFamily: "'DM Mono', monospace",
              fontSize: "9px",
              letterSpacing: "0.15em",
              color: "#3a3a4a",
              textTransform: "uppercase",
              marginBottom: "14px",
            }}
          >
            Score Breakdown
          </p>

          {dimensions.map((dim, i) => (
            <DimBar
              key={dim.label}
              label={dim.label}
              value={dim.value}
              weight={dim.weight}
              color={getScoreColor(dim.value)}
              delay={animate ? 400 + i * 80 : 0}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Compact inline variant (for cards / tables) ──────────────────────────────

interface ScorePillProps {
  score: number;
  className?: string;
}

export function ScorePill({ score, className = "" }: ScorePillProps) {
  const color = getScoreColor(score);
  return (
    <span
      className={className}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "6px",
        padding: "3px 10px 3px 8px",
        borderRadius: "999px",
        border: `1px solid ${color}40`,
        background: `${color}12`,
      }}
    >
      <span
        style={{
          width: 6,
          height: 6,
          borderRadius: "50%",
          background: color,
          boxShadow: `0 0 6px ${color}`,
          flexShrink: 0,
        }}
      />
      <span
        style={{
          fontFamily: "'DM Mono', monospace",
          fontSize: "12px",
          fontWeight: 700,
          color,
          letterSpacing: "0.02em",
        }}
      >
        {score.toFixed(1)}
      </span>
    </span>
  );
}

// ─── Loading skeleton ─────────────────────────────────────────────────────────

export function ScoreMeterSkeleton({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const { svgSize } = SIZES[size];
  return (
    <div
      style={{
        display: "inline-flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "24px",
      }}
    >
      <div
        style={{
          width: svgSize,
          height: svgSize,
          borderRadius: "50%",
          background: "linear-gradient(135deg, #0f0f16 0%, #1a1a24 50%, #0f0f16 100%)",
          backgroundSize: "200% 200%",
          animation: "shimmer 1.8s ease infinite",
        }}
      />
      <style>{`
        @keyframes shimmer {
          0% { background-position: 200% 0%; }
          100% { background-position: -200% 0%; }
        }
      `}</style>
    </div>
  );
}

export default ScoreMeter;
