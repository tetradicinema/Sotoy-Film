/**
 * Submit URLs to IndexNow (Bing, Yandex, Naver, Seznam; not Google).
 *
 *   npx tsx scripts/indexnow.ts --dry-run            # changed in the last 2 days, print only
 *   npx tsx scripts/indexnow.ts --since-days 2       # changed since 2 days ago (WIB), submit
 *   npx tsx scripts/indexnow.ts --all                # every URL in the live sitemap
 *   npx tsx scripts/indexnow.ts <url> [<url> ...]    # specific URLs
 */
import {
  INDEXNOW_BATCH_SIZE,
  INDEXNOW_ENDPOINT,
  INDEXNOW_HOST,
  INDEXNOW_KEY,
  INDEXNOW_KEY_LOCATION,
  chunk,
  keepOwnUrls,
  parseSitemapEntries,
  selectChangedSince,
  wibDateDaysAgo,
} from '../src/utils/indexNow';

const SITEMAP_URL = `https://${INDEXNOW_HOST}/sitemap.xml`;

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const all = args.includes('--all');
  const sinceIdx = args.indexOf('--since-days');
  const sinceDays = sinceIdx >= 0 ? Number(args[sinceIdx + 1]) : 2;
  const explicit = args.filter((a) => a.startsWith('http'));

  if (!Number.isFinite(sinceDays) || sinceDays < 0) throw new Error('--since-days must be a number');

  let urls: string[];
  if (explicit.length > 0) {
    urls = keepOwnUrls(explicit);
  } else {
    const res = await fetch(SITEMAP_URL, { headers: { 'User-Agent': 'SotoyFilm-IndexNow/1.0' } });
    if (!res.ok) throw new Error(`Sitemap fetch failed: ${res.status}`);
    const entries = parseSitemapEntries(await res.text());
    if (entries.length === 0) throw new Error('Sitemap has no URLs; refusing to submit');
    urls = all
      ? keepOwnUrls(entries.map((e) => e.loc))
      : selectChangedSince(entries, wibDateDaysAgo(new Date(), sinceDays));
    console.log(`Sitemap entries: ${entries.length}`);
  }

  console.log(`URLs to submit: ${urls.length}`);
  if (urls.length === 0) return;
  if (dryRun) {
    urls.slice(0, 50).forEach((u) => console.log(' ', u));
    if (urls.length > 50) console.log(`  ... and ${urls.length - 50} more`);
    return;
  }

  const keyCheck = await fetch(INDEXNOW_KEY_LOCATION);
  if ((await keyCheck.text()).trim() !== INDEXNOW_KEY) {
    throw new Error(`Key file at ${INDEXNOW_KEY_LOCATION} is missing or wrong; deploy it first`);
  }

  let failed = false;
  for (const batch of chunk(urls, INDEXNOW_BATCH_SIZE)) {
    const res = await fetch(INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        host: INDEXNOW_HOST,
        key: INDEXNOW_KEY,
        keyLocation: INDEXNOW_KEY_LOCATION,
        urlList: batch,
      }),
    });
    console.log(`Submitted ${batch.length} URLs -> HTTP ${res.status}`);
    if (res.status !== 200 && res.status !== 202) {
      failed = true;
      console.error((await res.text()).slice(0, 300));
    }
  }
  if (failed) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
