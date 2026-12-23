import {
  INDEXNOW_KEY,
  chunk,
  keepOwnUrls,
  parseSitemapEntries,
  selectChangedSince,
  wibDateDaysAgo,
} from '../src/utils/indexNow';
import fs from 'fs';

let failed = 0;
const check = (name: string, ok: boolean) => {
  console.log(`${ok ? '✓' : '✗'} ${name}`);
  if (!ok) failed++;
};

const xml = `<urlset>
<url><loc>https://www.sotoyfilm.my.id/</loc><lastmod>2026-12-22</lastmod></url>
<url><loc>https://www.sotoyfilm.my.id/artikel/a-b?x=1&amp;y=2</loc><lastmod>2026-12-01</lastmod></url>
<url><loc>https://other.example/x</loc><lastmod>2026-12-22</lastmod></url>
<url><loc>https://www.sotoyfilm.my.id/no-date</loc></url>
</urlset>`;
const entries = parseSitemapEntries(xml);
check('parses 4 entries', entries.length === 4);
check('decodes &amp;', entries[1].loc.endsWith('?x=1&y=2'));
check('missing lastmod is null', entries[3].lastmod === null);
const recent = selectChangedSince(entries, '2026-12-21');
check('recent keeps only own host with lastmod', recent.length === 1 && recent[0].endsWith('/'));
check('keepOwnUrls drops http, other hosts, junk, dupes',
  keepOwnUrls(['http://www.sotoyfilm.my.id/a', 'https://evil.example/a', 'nope',
    'https://www.sotoyfilm.my.id/a#x', 'https://www.sotoyfilm.my.id/a']).length === 1);
check('chunk splits 5 into 2,2,1', chunk([1, 2, 3, 4, 5], 2).map((c) => c.length).join() === '2,2,1');
check('WIB date rolls over (17:30 UTC is next day in WIB)',
  wibDateDaysAgo(new Date('2026-12-22T17:30:00Z'), 0) === '2026-12-23');
check('WIB date 2 days back', wibDateDaysAgo(new Date('2026-12-22T10:00:00Z'), 2) === '2026-12-20');
check('key file content equals key',
  fs.readFileSync(`public/${INDEXNOW_KEY}.txt`, 'utf8').trim() === INDEXNOW_KEY && /^[a-f0-9]{8,128}$/.test(INDEXNOW_KEY));

if (failed) process.exit(1);
console.log('IndexNow tests passed');
