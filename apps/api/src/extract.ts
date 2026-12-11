import mammoth from 'mammoth';

/** One unit we can cite. page is null for formats without pages (docx, txt). */
export interface Page { page: number | null; text: string }

export class UnsupportedFileError extends Error {}

const TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  text: 'text/plain',
} as const;

/** Decide the type from the bytes and the name, never from the browser-supplied MIME type alone. */
export function detectType(buf: Buffer, name: string): keyof typeof TYPES {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
  if (isZip && /\.docx$/i.test(name)) return 'docx';
  if (/\.(txt|md|markdown|csv)$/i.test(name) && !buf.subarray(0, 4096).includes(0)) return 'text';
  throw new UnsupportedFileError('Unsupported file. Upload PDF, DOCX, TXT, MD or CSV.');
}

export const mimeFor = (t: keyof typeof TYPES) => TYPES[t];

export async function extract(buf: Buffer, name: string): Promise<{ type: keyof typeof TYPES; pages: Page[] }> {
  const type = detectType(buf, name);
  if (type === 'pdf') return { type, pages: await extractPdf(buf) };
  if (type === 'docx') return { type, pages: [{ page: null, text: await extractDocx(buf) }] };
  let text = buf.toString('utf8');
  if (/\.csv$/i.test(name)) text = text.split(/\r?\n/).map(l => l.split(',').map(c => c.trim()).join(' | ')).join('\n');
  return { type, pages: [{ page: null, text }] };
}

interface Item { str: string; x: number; y: number; w: number; h: number }

/**
 * PDF text with layout kept. pdf.js gives positioned text fragments; we rebuild lines by y position
 * and mark wide horizontal gaps with " | " so table rows stay one readable row ("Plan | Price | Seats")
 * instead of a column-by-column word soup. That row structure is what lets the model read tables.
 */
export async function extractPdf(buf: Buffer): Promise<Page[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), useSystemFonts: true, verbosity: 0 });
  const doc = await task.promise;
  const pages: Page[] = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const items: Item[] = [];
      for (const it of tc.items as any[]) {
        if (typeof it.str !== 'string' || !it.str.trim()) continue;
        const [a, b, , , x, y] = it.transform as number[];
        items.push({ str: it.str, x, y, w: it.width, h: Math.abs(it.height) || Math.hypot(a, b) || 10 });
      }
      pages.push({ page: p, text: layoutLines(items).join('\n') });
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return pages;
}

interface Seg { x0: number; x1: number; text: string }
interface Line { y: number; h: number; segs: Seg[] }

/** Split one visual line into cells wherever the horizontal gap is wider than normal word spacing. */
function segments(line: Item[]): Seg[] {
  line.sort((a, b) => a.x - b.x);
  const segs: Seg[] = [];
  let cur: Seg | null = null;
  for (const it of line) {
    const gap = cur ? it.x - cur.x1 : 0;
    if (!cur || gap > Math.max(it.h * 1.5, 12)) {
      cur = { x0: it.x, x1: it.x + it.w, text: it.str };
      segs.push(cur);
    } else {
      if (gap > it.h * 0.15 && !/\s$/.test(cur.text) && !/^\s/.test(it.str)) cur.text += ' ';
      cur.text += it.str;
      cur.x1 = Math.max(cur.x1, it.x + it.w);
    }
  }
  for (const sg of segs) sg.text = sg.text.replace(/[ \t]+/g, ' ').trim();
  return segs.filter(sg => sg.text);
}

/**
 * Merge a wrapped table row back into one row. A line joins the row above it when it is tightly
 * spaced (same cell wrapping onto a new line) and fills fewer cells than the row: e.g.
 *   "Days per | Carry | Notice" + "Leave type" + "year | forward | required"
 *   -> "Leave type | Days per year | Carry forward | Notice required".
 * Full rows (same cell count) never merge, so compact tables keep their rows.
 */
function mergeInto(row: Seg[], segs: Seg[], h: number) {
  for (const sg of segs) {
    const col = row.find(c => (sg.x0 < c.x1 && sg.x1 > c.x0) || Math.abs(sg.x0 - c.x0) < h);
    if (col) { col.text += ' ' + sg.text; col.x0 = Math.min(col.x0, sg.x0); col.x1 = Math.max(col.x1, sg.x1); }
    else { row.push({ ...sg }); row.sort((a, b) => a.x0 - b.x0); }
  }
}

export function layoutLines(items: Item[]): string[] {
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  const raw: Item[][] = [];
  for (const it of items) {
    const line = raw[raw.length - 1];
    if (line && Math.abs(line[0].y - it.y) <= Math.max(2, it.h * 0.5)) line.push(it);
    else raw.push([it]);
  }
  const lines: Line[] = raw.map(l => ({ y: l[0].y, h: Math.max(...l.map(i => i.h)), segs: segments(l) })).filter(l => l.segs.length);

  // each segment of a must sit inside at most one column of b (a paragraph line spanning columns never merges)
  const fits = (a: Seg[], b: Seg[]) => a.every(sg => b.filter(c => sg.x0 < c.x1 && sg.x1 > c.x0).length <= 1);
  const out: { segs: Seg[]; y: number; merged: number }[] = [];
  for (const l of lines) {
    const prev = out[out.length - 1];
    const canMerge = prev && prev.y - l.y < l.h * 1.5 && (prev.segs.length >= 2 || l.segs.length >= 2) && prev.merged < 4;
    // wrapped text below a row: fewer cells than the row
    const below = canMerge && l.segs.length < prev.segs.length && fits(l.segs, prev.segs);
    // wrapped text above a row (vertically centred cells): the first line has fewer cells
    const above = canMerge && prev.merged === 0 && l.segs.length > prev.segs.length && fits(prev.segs, l.segs);
    if (below || above) {
      mergeInto(prev.segs, l.segs, l.h);
      prev.y = l.y; prev.merged++;
    } else {
      out.push({ segs: l.segs.map(s => ({ ...s })), y: l.y, merged: 0 });
    }
  }
  return out.map(r => r.segs.map(s => s.text).join(' | '));
}

async function extractDocx(buf: Buffer): Promise<string> {
  // HTML keeps tables; raw text would flatten every cell onto its own line.
  const { value: html } = await mammoth.convertToHtml({ buffer: buf });
  return html
    .replace(/<\/t[dh]>\s*<t[dh][^>]*>/gi, ' | ')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<\/(p|h[1-6]|li)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
