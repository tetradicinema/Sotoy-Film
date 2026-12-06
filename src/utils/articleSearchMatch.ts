/**
 * Pure article matching for the global search dropdown.
 *
 * Light article projections do not include `content` (the body), so an empty
 * content string must never match a query. Title, excerpt, category,
 * sub-category, tags and author remain searchable.
 */
export interface ArticleSearchFields {
  title?: string | null;
  excerpt?: string | null;
  content?: string | null;
  category?: string | null;
  subCategory?: string | null;
  tags?: ReadonlyArray<string | null | undefined> | null;
  author?: { name?: string | null } | null;
}

function includes(value: string | null | undefined, query: string): boolean {
  return typeof value === 'string' && value.toLowerCase().includes(query);
}

function tagsMatch(
  tags: ArticleSearchFields['tags'],
  query: string
): boolean {
  return Array.isArray(tags) && tags.some(tag => includes(tag, query));
}

export function articleMatchesSearch(
  article: ArticleSearchFields,
  query: string,
  terms: ReadonlyArray<string> = []
): boolean {
  const q = query.toLowerCase();
  const matchTitle = includes(article.title, q);
  const matchExcerpt = includes(article.excerpt, q);
  // A body-less light projection stores '' here; includes('', q) is false for
  // every non-empty query, so this can never create a false match.
  const matchContent = includes(article.content, q);
  const matchCategory =
    includes(article.category, q) || includes(article.subCategory, q);
  const matchTags = tagsMatch(article.tags, q);
  const matchAuthor = includes(article.author?.name, q);

  const allTerms = terms.length > 0 && terms.every(
    term =>
      includes(article.title, term) ||
      includes(article.category, term) ||
      tagsMatch(article.tags, term) ||
      includes(article.author?.name, term)
  );

  return (
    matchTitle ||
    matchExcerpt ||
    matchContent ||
    matchCategory ||
    matchTags ||
    matchAuthor ||
    allTerms
  );
}
