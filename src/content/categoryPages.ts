/**
 * Shared category-page copy for the five editorial hubs and their
 * sub-categories.
 *
 * The same module feeds the React category page, the edge middleware bot HTML,
 * the sitemap builders, and the client metadata resolver, so titles,
 * descriptions, and hub intros can never drift apart. Keep this file free of
 * React/DOM imports and side effects: it is imported by edge and build code.
 *
 * The hub intros are the canonical Indonesian copy. Do not paraphrase them.
 */

export type CategoryHubSlug =
  | 'movies'
  | 'series'
  | 'animation'
  | 'cinema-gear'
  | 'film-studies';

export interface CategoryContent {
  /** Canonical hub slug (legacy anime/animasi is normalized to animation). */
  hubSlug: CategoryHubSlug;
  /** Canonical sub-category slug, omitted on hub pages. */
  subCategorySlug?: string;
  /** Human label used for the page h1 and breadcrumbs. */
  displayName: string;
  /** Full document title, already branded with " - Sotoy Film". */
  title: string;
  /** Meta description (<=155 chars for hubs, <=160 chars for subs). */
  description: string;
  /** Hub intro paragraphs. Always empty on sub-category pages. */
  intro: string[];
}

interface HubDefinition {
  slug: CategoryHubSlug;
  displayName: string;
  intro: string;
  subCategories: { slug: string; label: string }[];
}

const HUB_DEFINITIONS: HubDefinition[] = [
  {
    slug: 'movies',
    displayName: 'Movies',
    intro:
      'Ulasan, kabar, dan daftar film dari bioskop, festival, hingga industri film Indonesia. Kami meliput jadwal tayang, hasil festival seperti FFI, dan membahas film yang layak ditonton. Setiap tulisan dibuat penulis Sotoy Film dan mengikuti Pedoman Redaksi.',
    subCategories: [
      { slug: 'news', label: 'Berita' },
      { slug: 'lists', label: 'Daftar' },
      { slug: 'reviews', label: 'Ulasan' },
    ],
  },
  {
    slug: 'series',
    displayName: 'Series',
    intro:
      'Kabar dan daftar tontonan serial dari layanan streaming dan televisi, dari adaptasi, prekuel, sampai musim baru. Koleksi ulasan serial masih kecil dan terus bertambah. Setiap tulisan dibuat penulis Sotoy Film dan mengikuti Pedoman Redaksi.',
    subCategories: [
      { slug: 'news', label: 'Berita' },
      { slug: 'lists', label: 'Daftar' },
      { slug: 'reviews', label: 'Ulasan' },
    ],
  },
  {
    slug: 'animation',
    displayName: 'Animation',
    intro:
      'Kabar anime, adaptasi manga, dan animasi layar lebar dari Jepang, termasuk jadwal rilis dan proyek live action. Setiap tulisan dibuat penulis Sotoy Film dan mengikuti Pedoman Redaksi.',
    subCategories: [
      { slug: 'news', label: 'Berita' },
      { slug: 'lists', label: 'Daftar' },
    ],
  },
  {
    slug: 'film-studies',
    displayName: 'Film Studies',
    intro:
      'Film Studies adalah ruang Sotoy Film untuk membahas cara film dibuat, bukan hanya hasil akhirnya: produksi, penyutradaraan, sinematografi, tata cahaya, dan pascaproduksi. Tulisan di sini ditujukan bagi pembuat film pemula, mahasiswa, dan penonton yang ingin memahami keputusan kreatif di balik layar. Koleksinya masih kecil dan terus bertambah.',
    subCategories: [
      { slug: 'producing', label: 'Produksi' },
      { slug: 'directing', label: 'Penyutradaraan' },
      { slug: 'cinematography', label: 'Sinematografi' },
      { slug: 'lighting', label: 'Tata Cahaya' },
      { slug: 'post-production', label: 'Pascaproduksi' },
    ],
  },
  {
    slug: 'cinema-gear',
    displayName: 'Cinema Gear',
    intro:
      'Berita dan pembahasan peralatan produksi film: kamera sinema, lensa, rig, dan pencahayaan. Kami meliput rilis gear baru dari sudut pandang pembuat film. Setiap tulisan dibuat penulis Sotoy Film dan mengikuti Pedoman Redaksi.',
    subCategories: [
      { slug: 'gear-news', label: 'Berita Gear' },
      { slug: 'gear-reviews', label: 'Ulasan Gear' },
    ],
  },
];

/** Returns the first sentence, including its terminal punctuation. */
function firstSentence(text: string): string {
  const match = /^.*?[.!?](?:\s|$)/.exec(text);
  return (match ? match[0] : text).trim();
}

/**
 * Trims to at most `max` characters at a word boundary, appending an ellipsis
 * only when text was actually removed. The ellipsis is included in `max`.
 */
function trimDescription(text: string, max: number): string {
  if (text.length <= max) return text;
  const slice = text.slice(0, max - 3);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = (lastSpace > 0 ? slice.slice(0, lastSpace) : slice).trim();
  return `${cut}...`;
}

const hubLabels: Record<string, string> = {};
const subLabels: Record<string, string> = {};

function buildContent(): Record<string, CategoryContent> {
  const content: Record<string, CategoryContent> = {};

  for (const hub of HUB_DEFINITIONS) {
    hubLabels[hub.slug] = hub.displayName;
    content[hub.slug] = {
      hubSlug: hub.slug,
      displayName: hub.displayName,
      title: `${hub.displayName} - Sotoy Film`,
      description: trimDescription(firstSentence(hub.intro), 155),
      intro: [hub.intro],
    };

    for (const sub of hub.subCategories) {
      const displayName = `${sub.label} ${hub.displayName}`;
      subLabels[`${hub.slug}/${sub.slug}`] = sub.label;
      content[`${hub.slug}/${sub.slug}`] = {
        hubSlug: hub.slug,
        subCategorySlug: sub.slug,
        displayName,
        title: `${displayName} - Sotoy Film`,
        description: `Kumpulan ${sub.label} ${hub.displayName} dari Sotoy Film: artikel terbaru yang ditulis penulis Sotoy dan mengikuti Pedoman Redaksi.`,
        intro: [],
      };
    }
  }

  return content;
}

/** Keyed by hub slug (`movies`) and `hub/sub` (`movies/reviews`). */
export const CATEGORY_CONTENT: Record<string, CategoryContent> = buildContent();

/** Human hub labels keyed by hub slug. */
export const CATEGORY_HUB_LABELS: Record<string, string> = hubLabels;

/** Human sub-category labels keyed by `hub/sub`. */
export const CATEGORY_SUB_LABELS: Record<string, string> = subLabels;

/** Sub-category slugs grouped by hub. */
export const CATEGORY_SLUGS: Record<CategoryHubSlug, readonly string[]> = {
  movies: ['news', 'lists', 'reviews'],
  series: ['news', 'lists', 'reviews'],
  animation: ['news', 'lists'],
  'cinema-gear': ['gear-news', 'gear-reviews'],
  'film-studies': [
    'producing',
    'directing',
    'cinematography',
    'lighting',
    'post-production',
  ],
};

/** Every valid content key, hubs first, then `hub/sub`. */
export const ALL_CATEGORY_SLUGS: readonly string[] = [
  ...Object.keys(CATEGORY_SLUGS),
  ...Object.entries(CATEGORY_SLUGS).flatMap(([hub, subs]) =>
    subs.map(sub => `${hub}/${sub}`)
  ),
];

/** Normalizes legacy anime/animasi taxonomy values and case. */
export function normalizeCategorySlug(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const lower = raw.trim().toLowerCase();
  if (!lower) return null;
  if (lower === 'anime' || lower === 'animasi') return 'animation';
  return lower;
}

/**
 * Resolves the shared content for a hub or `hub/sub` pair. Unknown categories
 * and unknown sub-categories return null so callers can render a 404 instead
 * of silently falling back to Movies.
 */
export function getCategoryContent(
  category?: string | null,
  subCategory?: string | null
): CategoryContent | null {
  const hub = normalizeCategorySlug(category);
  if (!hub) return null;

  const hubContent = CATEGORY_CONTENT[hub];
  if (!hubContent) return null;

  if (subCategory === undefined || subCategory === null) return hubContent;
  const sub = String(subCategory).trim().toLowerCase();
  if (!sub) return hubContent;

  return CATEGORY_CONTENT[`${hub}/${sub}`] ?? null;
}

/** True only for a known hub or a known hub/sub pair. */
export function isKnownCategory(
  category?: string | null,
  subCategory?: string | null
): boolean {
  return getCategoryContent(category, subCategory) !== null;
}
