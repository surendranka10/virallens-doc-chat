import type { Page } from './extract.js';

export interface Chunk { page: number | null; text: string }

const isTableRow = (l: string) => (l.match(/ \| /g)?.length ?? 0) >= 1;

/** Split an over-long line (e.g. a paragraph in a .txt file) at sentence boundaries. */
function splitLong(line: string, max: number): string[] {
  if (line.length <= max) return [line];
  const parts = line.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [line];
  const out: string[] = [];
  let cur = '';
  for (const s of parts) {
    if ((cur + s).length > max && cur) { out.push(cur.trim()); cur = ''; }
    if (s.length > max) { for (let i = 0; i < s.length; i += max) out.push(s.slice(i, i + max)); continue; }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/**
 * Chunks never cross a page, so every citation points at one page.
 * Consecutive chunks overlap a little so a sentence cut at a boundary is still whole somewhere.
 * When a chunk starts in the middle of a table, the table's header row is repeated on top,
 * otherwise "| 1,200 | 30 days |" means nothing on its own.
 */
export function chunkPages(pages: Page[], size = 1200, overlap = 200): Chunk[] {
  const chunks: Chunk[] = [];
  for (const { page, text } of pages) {
    const lines = text.split(/\n+/).map(l => l.trim()).filter(Boolean).flatMap(l => splitLong(l, size));
    // header row of the table each line belongs to (if any)
    const headerOf: (string | null)[] = [];
    let header: string | null = null;
    for (const l of lines) {
      if (isTableRow(l)) header ??= l; else header = null;
      headerOf.push(isTableRow(l) ? header : null);
    }

    let cur: string[] = [];
    let curLen = 0;
    const flush = (nextIdx: number) => {
      if (!cur.length) return;
      chunks.push({ page, text: cur.join('\n') });
      // carry the tail as overlap
      const carry: string[] = [];
      let n = 0;
      for (let i = cur.length - 1; i >= 0 && n + cur[i].length <= overlap; i--) { carry.unshift(cur[i]); n += cur[i].length; }
      cur = carry; curLen = n;
      const h = headerOf[nextIdx];
      if (h && lines[nextIdx] !== h && cur[0] !== h) { cur.unshift(h); curLen += h.length; }
    };
    lines.forEach((l, i) => {
      if (curLen + l.length > size && cur.length) flush(i);
      cur.push(l); curLen += l.length + 1;
    });
    if (cur.length) {
      const last = chunks[chunks.length - 1];
      const joined = cur.join('\n');
      // drop a trailing chunk that is pure overlap
      if (!(last && last.page === page && last.text.endsWith(joined))) chunks.push({ page, text: joined });
    }
  }
  return chunks;
}
