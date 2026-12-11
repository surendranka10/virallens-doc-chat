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

export function layoutLines(items: Item[]): string[] {
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Item[][] = [];
  for (const it of items) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line[0].y - it.y) <= Math.max(2, it.h * 0.5)) line.push(it);
    else lines.push([it]);
  }
  return lines.map(line => {
    line.sort((a, b) => a.x - b.x);
    let out = '';
    let end = -Infinity;
    for (const it of line) {
      const gap = it.x - end;
      if (out) {
        if (gap > Math.max(it.h * 1.5, 12)) out += ' | ';
        else if (gap > it.h * 0.15 && !/\s$/.test(out) && !/^\s/.test(it.str)) out += ' ';
      }
      out += it.str;
      end = it.x + it.w;
    }
    return out.replace(/[ \t]+/g, ' ').trim();
  }).filter(Boolean);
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
