export function normalizeThaiSearchToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[·•|()[\]{}'"`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips Thai tone marks, karan, and short above/below vowel marks for fuzzy matching
 * (e.g. "เดซี" matches "เดซี่", "มอนสเตอรา" matches "มอนสเตอร่า").
 */
export function stripThaiMarks(raw: string): string {
  return normalizeThaiSearchToken(raw).replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '');
}

function bigrams(str: string): string[] {
  const s = str.replace(/\s+/g, '');
  if (s.length < 2) return s ? [s] : [];
  const out: string[] = [];
  for (let i = 0; i < s.length - 1; i++) {
    out.push(s.slice(i, i + 2));
  }
  return out;
}

export function diceCoefficient(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ba = bigrams(a);
  const bb = bigrams(b);
  if (ba.length === 0 || bb.length === 0) return 0;

  const counts = new Map<string, number>();
  for (const g of ba) counts.set(g, (counts.get(g) ?? 0) + 1);

  let overlap = 0;
  for (const g of bb) {
    const c = counts.get(g) ?? 0;
    if (c > 0) {
      overlap++;
      counts.set(g, c - 1);
    }
  }
  return (2 * overlap) / (ba.length + bb.length);
}

export function levenshteinDistance(a: string, b: string, maxCap = 6): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > maxCap) return maxCap + 1;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxCap) return maxCap + 1;
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

export function computeFuzzyTermScore(queryRaw: string, candidateRaw: string): number {
  const q = normalizeThaiSearchToken(queryRaw);
  const c = normalizeThaiSearchToken(candidateRaw);
  if (!q || !c) return 0;

  if (c === q) return 1.0;
  if (c.startsWith(q)) return 0.96;
  if (c.includes(q)) return 0.9;

  const qStripped = stripThaiMarks(q);
  const cStripped = stripThaiMarks(c);
  if (qStripped.length >= 2) {
    if (cStripped === qStripped) return 0.94;
    if (cStripped.startsWith(qStripped)) return 0.88;
    if (cStripped.includes(qStripped)) return 0.84;
  }

  const dice = Math.max(diceCoefficient(q, c), diceCoefficient(qStripped, cStripped));

  // Word-level edit distance for English / Thai multi-word candidates
  const words = c.split(/\s+/).filter((w) => w.length >= 3);
  const qWords = q.split(/\s+/).filter((w) => w.length >= 2);
  let wordEditBoost = 0;
  for (const qw of qWords) {
    for (const cw of words) {
      const maxEdits = qw.length <= 4 ? 1 : 2;
      const dist = levenshteinDistance(qw, cw, maxEdits);
      if (dist <= maxEdits) {
        const ratio = 1 - dist / Math.max(qw.length, cw.length);
        if (ratio > wordEditBoost) wordEditBoost = ratio * 0.85;
      }
    }
  }

  const wholeMaxEdits = q.length <= 5 ? 1 : 2;
  const wholeDist = levenshteinDistance(qStripped, cStripped, wholeMaxEdits);
  const wholeBoost =
    wholeDist <= wholeMaxEdits
      ? (1 - wholeDist / Math.max(qStripped.length, cStripped.length, 1)) * 0.86
      : 0;

  return Math.max(dice * 0.88, wordEditBoost, wholeBoost);
}

export function buildThaiSearchText(item: {
  commonNameTh: string;
  commonNameEn: string | null;
  tradeName?: string | null;
  scientificName: string;
  familyName: string;
  otherNamesTh: string[];
  marketNames?: string[];
  nurseryNames?: string[];
  aliases?: string[];
  synonyms?: string[];
  descriptionTh: string;
}): string {
  return [
    item.commonNameTh,
    item.commonNameEn || '',
    item.tradeName || '',
    ...(item.marketNames || []),
    ...(item.nurseryNames || []),
    ...item.otherNamesTh,
    ...(item.aliases || []),
    item.scientificName,
    item.familyName,
    ...(item.synonyms || []),
    item.descriptionTh,
  ]
    .filter(Boolean)
    .join(' | ')
    .toLowerCase();
}
