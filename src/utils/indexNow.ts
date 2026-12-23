export const INDEXNOW_HOST = 'www.sotoyfilm.my.id';
export const INDEXNOW_KEY = 'b28adf3068d04ab79c150916900c5f9a';
export const INDEXNOW_KEY_LOCATION = `https://${INDEXNOW_HOST}/${INDEXNOW_KEY}.txt`;
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
/** Protocol limit is 10,000 URLs per request. */
export const INDEXNOW_BATCH_SIZE = 5000;

export interface SitemapEntry {
  loc: string;
  lastmod: string | null;
}

const decodeXml = (s: string): string =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");

export function parseSitemapEntries(xml: string): SitemapEntry[] {
  const entries: SitemapEntry[] = [];
  for (const block of xml.match(/<url>[\s\S]*?<\/url>/g) ?? []) {
    const loc = block.match(/<loc>\s*([^<]+?)\s*<\/loc>/)?.[1];
    if (!loc) continue;
    const lastmod = block.match(/<lastmod>\s*([^<]+?)\s*<\/lastmod>/)?.[1] ?? null;
    entries.push({ loc: decodeXml(loc), lastmod });
  }
  return entries;
}

/** Only URLs on our own host, https, no fragments, deduplicated. */
export function keepOwnUrls(urls: string[]): string[] {
  const out = new Set<string>();
  for (const raw of urls) {
    try {
      const u = new URL(raw.trim());
      if (u.protocol !== 'https:' || u.hostname !== INDEXNOW_HOST) continue;
      u.hash = '';
      out.add(u.toString());
    } catch {
      /* ignore malformed */
    }
  }
  return [...out];
}

/** `sinceDate` is YYYY-MM-DD; entries without a lastmod are skipped. */
export function selectChangedSince(entries: SitemapEntry[], sinceDate: string): string[] {
  return keepOwnUrls(
    entries.filter((e) => e.lastmod && e.lastmod.slice(0, 10) >= sinceDate).map((e) => e.loc)
  );
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Calendar date in WIB (UTC+7), `daysBack` days before `now`. */
export function wibDateDaysAgo(now: Date, daysBack: number): string {
  const wib = new Date(now.getTime() + 7 * 3600 * 1000 - daysBack * 86400 * 1000);
  return wib.toISOString().slice(0, 10);
}
