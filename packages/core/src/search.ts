/** Lower-cases and strips accents so that "cafe" finds "Café". */
export function fold(text: string): string {
  return text.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

/** True when every word of the query appears in at least one of the fields. */
export function matches(query: string, fields: string[]): boolean {
  const haystack = fields.map(fold);
  return fold(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.some((field) => field.includes(word)));
}

export function normalizeTags(tags: string[]): string[] {
  const cleaned = tags.map((tag) => tag.trim().replace(/\s+/g, ' ').toLowerCase()).filter(Boolean);
  return [...new Set(cleaned)];
}
