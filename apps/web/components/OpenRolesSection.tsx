import type { CompanyReport } from "@companyscore/shared-types";

function monthYear(iso: string) {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
  } catch {
    return "Unknown";
  }
}

export function OpenRolesSection(props: {
  openRoles: CompanyReport["openRoles"] | null | undefined;
  isIndia: boolean;
}) {
  const data = props.openRoles ?? null;

  if (!data) {
    return (
      <section>
        <div
          style={{
            background: "#0f0f16",
            border: "1px solid #1c1c26",
            borderRadius: "12px",
            padding: "18px",
          }}
        >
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
            OPEN ROLES
          </p>
          <p style={{ fontSize: 13, color: "#6a6a7a" }}>Fetching live roles...</p>
        </div>
      </section>
    );
  }

  const total = data.total ?? 0;
  const lowHiring = total > 0 && total < 5;

  return (
    <section>
      <div
        style={{
          background: "#0f0f16",
          border: "1px solid #1c1c26",
          borderRadius: "12px",
          padding: "18px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <p
            style={{
              fontFamily: "'DM Mono', monospace",
              fontSize: "10px",
              letterSpacing: "0.2em",
              color: "#3a3a4a",
              textTransform: "uppercase",
            }}
          >
            OPEN ROLES · {total} total · via {data.source} · {monthYear(data.lastUpdated)}
          </p>
          <a
            href={data.jobsPageUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              fontFamily: "'DM Mono', monospace",
              fontSize: "10px",
              letterSpacing: "0.1em",
              color: "#e8ff47",
              textDecoration: "none",
              border: "1px solid #2a2a36",
              borderRadius: "8px",
              padding: "8px 12px",
              background: "#0a0a0b",
            }}
          >
            VIEW ALL ROLES →
          </a>
        </div>

        {total === 0 && (
          <p style={{ marginTop: 10, fontSize: 13, color: "#6a6a7a" }}>
            No open roles found at this time · last checked {monthYear(data.lastUpdated)}
          </p>
        )}

        {lowHiring && (
          <p style={{ marginTop: 10, fontSize: 13, color: "#fbbf24" }}>
            Hiring activity is low — only {total} roles found
          </p>
        )}

        {total > 0 && (
          <>
            <div
              style={{
                display: "grid",
                gridTemplateColumns:
                  data.technical.count === 0 ? "1fr 1fr" : "1fr 1fr 1fr",
                gap: "10px",
                marginTop: 14,
              }}
            >
              {data.technical.count > 0 && (
                <MiniStat title="💻 TECHNICAL" value={`${data.technical.count} roles`} />
              )}
              <MiniStat title="📊 BUSINESS" value={`${data.nonTechnical.count} roles`} />
              <MiniStat title="🎨 DESIGN" value={`${data.design.count} roles`} />
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: data.technical.count === 0 ? "1fr" : "1fr 1fr",
                gap: "16px",
                marginTop: 16,
              }}
            >
              {data.technical.count > 0 && (
                <TopList title="💻 TOP TECHNICAL ROLES" items={data.technical.topTitles} />
              )}
              <TopList title="📊 TOP BUSINESS ROLES" items={data.nonTechnical.topTitles} />
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function MiniStat(props: { title: string; value: string }) {
  return (
    <div
      style={{
        border: "1px solid #1c1c26",
        background: "#0a0a0b",
        borderRadius: "10px",
        padding: "12px 12px",
      }}
    >
      <p
        style={{
          fontFamily: "'DM Mono', monospace",
          fontSize: "10px",
          letterSpacing: "0.16em",
          color: "#8a8a9a",
          marginBottom: 8,
        }}
      >
        {props.title}
      </p>
      <p style={{ fontSize: 14, color: "#e0e0ee", fontWeight: 600 }}>{props.value}</p>
    </div>
  );
}

function TopList(props: { title: string; items: string[] }) {
  return (
    <div>
      <p
        style={{
          fontFamily: "'DM Mono', monospace",
          fontSize: "10px",
          letterSpacing: "0.16em",
          color: "#3a3a4a",
          textTransform: "uppercase",
          marginBottom: 10,
        }}
      >
        {props.title}
      </p>
      <div style={{ borderTop: "1px solid #1c1c26", paddingTop: 10 }}>
        <ul style={{ marginLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
          {(props.items ?? []).slice(0, 5).map((t, i) => (
            <li key={i} style={{ fontSize: 13, color: "#c8c8d8", lineHeight: 1.5 }}>
              {t}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

