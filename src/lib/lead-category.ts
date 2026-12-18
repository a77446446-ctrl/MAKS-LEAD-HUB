export type LeadCategoryRule = {
  slug: string;
  name?: string;
  plusKeywords?: string | null;
  minusKeywords?: string | null;
};

export type LeadCategoryMatch = {
  categorySlug: string;
  matched: boolean;
  score: number;
  matchedKeywords: string[];
};

type RankedCategory = LeadCategoryMatch & {
  headlineScore: number;
  matchedCharacters: number;
};

export function normalizeCategoryText(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase('ru-RU')
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function keywords(value: string | null | undefined): string[] {
  return [...new Set(
    String(value || '')
      .split(/[,;\n]+/)
      .map(normalizeCategoryText)
      .filter(Boolean),
  )];
}

const FALSE_PREFIX_TAILS: Record<string, RegExp> = {
  'авто': /^(?:бус|мат|р|ном)/u,
};

function containsKeyword(normalizedText: string, keyword: string): boolean {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (keyword.length > 3) {
    const falseTail = FALSE_PREFIX_TAILS[keyword];
    if (!falseTail) {
      return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}`, 'u').test(normalizedText);
    }
    const matcher = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}([\\p{L}\\p{N}]*)`, 'gu');
    for (const match of normalizedText.matchAll(matcher)) {
      const tail = match[2] || '';
      if (!falseTail.test(tail)) return true;
    }
    return false;
  }
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(normalizedText);
}

function extractHeadlineText(rawText: string): string {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 2);
  return normalizeCategoryText(lines.join(' ').slice(0, 180));
}

export function allowsLeadCategory(text: string, category: LeadCategoryRule): boolean {
  const normalizedText = normalizeCategoryText(text);
  return !keywords(category.minusKeywords).some(keyword => containsKeyword(normalizedText, keyword));
}

export function categoriesAllowedForLead<T extends LeadCategoryRule>(text: string, categories: T[]): T[] {
  const normalizedText = normalizeCategoryText(text);
  return categories.filter((category) => !keywords(category.minusKeywords).some((keyword) => containsKeyword(normalizedText, keyword)));
}

export function classifyLeadCategory(
  text: string,
  categories: LeadCategoryRule[],
): LeadCategoryMatch {
  const normalizedText = normalizeCategoryText(text);
  if (!normalizedText) {
    return { categorySlug: 'other', matched: false, score: 0, matchedKeywords: [] };
  }
  const normalizedHeadline = extractHeadlineText(text);

  const ranked: RankedCategory[] = [];
  for (const category of categories) {
    const categorySlug = String(category.slug || '').trim();
    if (!categorySlug) continue;

    const minusKeywords = keywords(category.minusKeywords);
    if (minusKeywords.some((keyword) => containsKeyword(normalizedText, keyword))) continue;

    const matchedKeywords = keywords(category.plusKeywords)
      .filter((keyword) => containsKeyword(normalizedText, keyword));
    if (matchedKeywords.length === 0) continue;

    const headlineScore = normalizedHeadline
      ? matchedKeywords.reduce(
          (total, keyword) => total + (containsKeyword(normalizedHeadline, keyword) ? (keyword.length > 5 ? 4 : 3) : 0),
          0,
        )
      : 0;
    const bodyScore = matchedKeywords.reduce((total, keyword) => total + (keyword.length > 5 ? 2 : 1), 0);

    ranked.push({
      categorySlug,
      matched: true,
      headlineScore,
      score: bodyScore + headlineScore,
      matchedKeywords,
      matchedCharacters: matchedKeywords.reduce((total, keyword) => total + keyword.length, 0),
    });
  }

  ranked.sort((left, right) =>
    right.headlineScore - left.headlineScore
    || right.score - left.score
    || right.matchedKeywords.length - left.matchedKeywords.length
    || right.matchedCharacters - left.matchedCharacters
    || left.categorySlug.localeCompare(right.categorySlug, 'ru-RU')
  );

  const winner = ranked[0];
  if (!winner) {
    return { categorySlug: 'other', matched: false, score: 0, matchedKeywords: [] };
  }
  return {
    categorySlug: winner.categorySlug,
    matched: true,
    score: winner.score,
    matchedKeywords: winner.matchedKeywords,
  };
}
