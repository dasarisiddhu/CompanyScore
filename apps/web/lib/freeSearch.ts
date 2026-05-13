import type { DisambiguationCandidate, Region } from "@companyscore/shared-types";

interface WikidataSearchResult {
  id: string;
  label?: string;
  description?: string;
  concepturi?: string;
}

interface WikidataEntity {
  labels?: { en?: { value?: string } };
  descriptions?: { en?: { value?: string } };
  claims?: {
    P856?: Array<{
      mainsnak?: {
        datavalue?: {
          value?: string;
        };
      };
    }>;
  };
}

export async function searchWikidataCompanies(
  name: string,
  region: Region = "GLOBAL",
  limit = 6
): Promise<DisambiguationCandidate[]> {
  const searchUrl = new URL("https://www.wikidata.org/w/api.php");
  searchUrl.searchParams.set("action", "wbsearchentities");
  searchUrl.searchParams.set("search", name);
  searchUrl.searchParams.set("language", "en");
  searchUrl.searchParams.set("format", "json");
  searchUrl.searchParams.set("limit", String(limit));

  const searchRes = await fetch(searchUrl.toString(), {
    next: { revalidate: 3600 },
    headers: { "User-Agent": "CompanyScore/1.0 (+https://companyscore.dev)" },
  });
  if (!searchRes.ok) return [];

  const searchData = await searchRes.json();
  const results = (searchData.search ?? []) as WikidataSearchResult[];
  const ids = results.map((item) => item.id).filter(Boolean);
  if (!ids.length) return [];

  const entityUrl = new URL("https://www.wikidata.org/w/api.php");
  entityUrl.searchParams.set("action", "wbgetentities");
  entityUrl.searchParams.set("ids", ids.join("|"));
  entityUrl.searchParams.set("props", "claims|descriptions|labels");
  entityUrl.searchParams.set("languages", "en");
  entityUrl.searchParams.set("format", "json");

  const entityRes = await fetch(entityUrl.toString(), {
    next: { revalidate: 3600 },
    headers: { "User-Agent": "CompanyScore/1.0 (+https://companyscore.dev)" },
  });
  if (!entityRes.ok) return [];

  const entityData = await entityRes.json();
  const entities = (entityData.entities ?? {}) as Record<string, WikidataEntity>;

  return results
    .map((result, index) => {
      const entity = entities[result.id];
      const officialWebsite = entity?.claims?.P856?.[0]?.mainsnak?.datavalue?.value ?? null;
      const domain = officialWebsite ? extractDomain(officialWebsite) : "";
      const label = entity?.labels?.en?.value ?? result.label ?? name;
      const description =
        entity?.descriptions?.en?.value ?? result.description ?? "Wikidata entity";

      return {
        id: `wikidata_${result.id}`,
        name: label,
        domain,
        snippet: description.slice(0, 200),
        sourceUrl: officialWebsite ?? result.concepturi ?? `https://www.wikidata.org/wiki/${result.id}`,
        confidence: domain ? Math.max(0.45, 0.82 - index * 0.08) : Math.max(0.3, 0.55 - index * 0.06),
        region,
      } satisfies DisambiguationCandidate;
    })
    .filter((candidate) => isLikelyCompanyCandidate(candidate, name));
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function isLikelyCompanyCandidate(
  candidate: DisambiguationCandidate,
  query: string
): boolean {
  const haystack = `${candidate.name} ${candidate.snippet}`.toLowerCase();
  const queryToken = query.toLowerCase().split(/\s+/)[0] ?? "";
  const orgWords = /company|business|corporation|software|technology|startup|platform|manufacturer|enterprise|bank|retail|services|organization|organisation/i;
  return candidate.domain.length > 0 || haystack.includes(queryToken) || orgWords.test(haystack);
}
