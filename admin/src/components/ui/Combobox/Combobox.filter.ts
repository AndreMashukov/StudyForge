/**
 * Matches when every typed word appears in the option label, in any order.
 * Scores are all-or-nothing so cmdk keeps the original option order, and the
 * option value (often an opaque Firestore id) is ignored.
 */
export function filterByLabel(
  _value: string,
  search: string,
  keywords: string[] = [],
): number {
  const label = keywords.join(' ').toLowerCase();
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return words.every((word) => label.includes(word)) ? 1 : 0;
}
