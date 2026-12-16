function normalizeHeading(heading: string) {
  return heading.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function findVoiceSection<T>(
  sections: readonly T[],
  getHeading: (section: T) => string,
  heading?: string,
): T | undefined {
  if (!heading) return;
  const normalized = normalizeHeading(heading);
  if (!normalized) return;
  const matches = sections.filter(
    (section) => normalizeHeading(getHeading(section)) === normalized,
  );
  return matches.length === 1 ? matches[0] : undefined;
}
