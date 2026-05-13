// ==============================================================
// CompanyScore — Root Layout
// apps/web/app/layout.tsx
// ==============================================================

import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: {
    default: "CompanyScore — Brutally honest company intelligence",
    template: "%s · CompanyScore",
  },
  description:
    "Search any company. Get an AI-scored, source-backed report in under 45 seconds — " +
    "Reddit, Glassdoor, government registries, Layoffs.fyi, and more. No PR fluff.",
  keywords: [
    "company review",
    "glassdoor alternative",
    "company score",
    "is this company legit",
    "company layoff check",
    "company research tool",
    "job offer due diligence",
  ],
  authors: [{ name: "CompanyScore" }],
  creator: "CompanyScore",
  metadataBase: new URL(process.env.APP_URL ?? "https://companyscore.dev"),
  openGraph: {
    type: "website",
    locale: "en_US",
    url: process.env.APP_URL ?? "https://companyscore.dev",
    siteName: "CompanyScore",
    title: "CompanyScore — Know the truth before you sign",
    description: "AI-powered company intelligence. 6 sources. 45 seconds. No PR fluff.",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "CompanyScore — Brutally honest company intelligence",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "CompanyScore — Know the truth before you sign",
    description: "AI-powered company intelligence. 6 sources. 45 seconds. No PR fluff.",
    images: ["/og-image.png"],
    creator: "@companyscore",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  icons: {
    icon: "/favicon.ico",
    apple: "/apple-touch-icon.png",
    shortcut: "/favicon-16x16.png",
  },
  manifest: "/site.webmanifest",
};

export const viewport: Viewport = {
  themeColor: "#0a0a0b",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

// --------------------------------------------------------------
// LAYOUT
// --------------------------------------------------------------

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Preconnect to Google Fonts */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />

        {/*
          Fonts loaded via @import inside each page's <style> tag for
          per-page flexibility. This avoids a global FOUT on every page.
          If you prefer a single global font load, uncomment below:
        */}
        {/* <link
          href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;900&family=IBM+Plex+Mono:wght@400;500&family=DM+Sans:ital,wght@0,300;0,400;0,500;1,300&display=swap"
          rel="stylesheet"
        /> */}

        {/* Structured data — website */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "WebSite",
              name: "CompanyScore",
              url: process.env.APP_URL ?? "https://companyscore.dev",
              description: "AI-powered company intelligence",
              potentialAction: {
                "@type": "SearchAction",
                target: {
                  "@type": "EntryPoint",
                  urlTemplate: `${process.env.APP_URL ?? "https://companyscore.dev"}/report?q={search_term_string}`,
                },
                "query-input": "required name=search_term_string",
              },
            }),
          }}
        />
      </head>

      <body>
        {/* Global baseline reset — minimal, scoped to body */}
        <style
          dangerouslySetInnerHTML={{
            __html: `
          *, *::before, *::after {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
          }

          html {
            -webkit-text-size-adjust: 100%;
            tab-size: 4;
            scroll-behavior: smooth;
          }

          body {
            background:  #0a0a0b;
            color:       #e8e8ea;
            line-height: 1.5;
            -webkit-font-smoothing:  antialiased;
            -moz-osx-font-smoothing: grayscale;
            text-rendering: optimizeLegibility;
          }

          /* Respect prefers-reduced-motion */
          @media (prefers-reduced-motion: reduce) {
            *, *::before, *::after {
              animation-duration:        0.01ms !important;
              animation-iteration-count: 1      !important;
              transition-duration:       0.01ms !important;
              scroll-behavior:           auto   !important;
            }
          }

          /* Focus ring — visible only on keyboard nav */
          :focus-visible {
            outline:        2px solid #e8c547;
            outline-offset: 3px;
            border-radius:  2px;
          }
          :focus:not(:focus-visible) { outline: none; }

          /* Scrollbar styling */
          ::-webkit-scrollbar       { width: 6px; height: 6px; }
          ::-webkit-scrollbar-track { background: #0a0a0b; }
          ::-webkit-scrollbar-thumb { background: #2a2a2f; border-radius: 3px; }
          ::-webkit-scrollbar-thumb:hover { background: #3a3a3f; }

          /* Selection */
          ::selection {
            background: rgba(232, 197, 71, 0.25);
            color: #e8e8ea;
          }

          /* Next.js image optimization */
          img { max-width: 100%; height: auto; }

          /* Remove button defaults */
          button { cursor: pointer; }

          /* Remove link defaults */
          a { color: inherit; }
        `,
          }}
        />

        {children}
      </body>
    </html>
  );
}
