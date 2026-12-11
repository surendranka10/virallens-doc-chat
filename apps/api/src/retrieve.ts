import type { DB } from './db.js';
import { config } from './config.js';
import { embed, embedModelId } from './llm.js';

export interface Hit {
  chunkId: number; documentId: string; lineageId: string; documentName: string; version: number;
  page: number | null; text: string; similarity: number; keywordRank: number | null; score: number;
}

const STOP = new Set('a an and are as at be by can could did do does for from had has have how i if in into is it its me my of on or our should so than that the their them then there these they this to was we were what when where which who whom why will with would you your about any all also been being both each few more most other some such only own same too very just not no nor please tell show give find list according document documents doc file files say says said'.split(' '));

/** Words from the question as an FTS5 OR-query. Quoting each token stops FTS syntax injection. */
export function ftsQuery(q: string): string | null {
  const toks = [...new Set((q.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'.-]*/gu) ?? [])
    .map(t => t.replace(/[.'-]+$/, ''))
    .filter(t => t.length > 1 && !STOP.has(t)))].slice(0, 16);
  return toks.length ? toks.map(t => `"${t.replace(/"/g, '')}"`).join(' OR ') : null;
}

/**
 * Hybrid search over ONE user's ready documents.
 * - Vectors catch paraphrases ("how long do I have to give notice" ~ "termination period").
 * - BM25 keyword search catches exact things vectors blur: clause numbers, codes, names, figures in tables.
 * Both lists are merged with reciprocal-rank fusion, which needs no score calibration between them.
 * Every query is filtered by user_id in SQL; there is no code path that searches across users.
 */
export async function retrieve(db: DB, userId: string, question: string, documentIds?: string[]): Promise<Hit[]> {
  const docFilter = documentIds?.length ? `AND d.id IN (${documentIds.map(() => '?').join(',')})` : '';
  const params = documentIds?.length ? documentIds : [];

  const rows = db.prepare(`
    SELECT c.id, c.document_id, c.page, c.text, c.embedding, d.name, d.version, d.lineage_id
    FROM chunks c JOIN documents d ON d.id = c.document_id
    WHERE c.user_id = ? AND d.user_id = ? AND d.status = 'ready' AND c.embed_model = ? ${docFilter}
  `).all(userId, userId, embedModelId(), ...params) as any[];
  if (!rows.length) return [];

  const [q] = await embed([question], 'query');
  const sims = rows.map(r => {
    const v = new Float32Array(r.embedding.buffer, r.embedding.byteOffset, r.embedding.byteLength / 4);
    let dot = 0;
    for (let i = 0; i < v.length; i++) dot += v[i] * q[i];
    return { r, sim: dot };
  }).sort((a, b) => b.sim - a.sim);

  const byId = new Map<number, Hit>();
  const N = config.candidatesPerRetriever;
  const RRF_K = 60;
  sims.slice(0, N).forEach(({ r, sim }, i) => {
    byId.set(r.id, {
      chunkId: r.id, documentId: r.document_id, lineageId: r.lineage_id, documentName: r.name, version: r.version,
      page: r.page, text: r.text, similarity: sim, keywordRank: null, score: 1 / (RRF_K + i + 1),
    });
  });

  const fq = ftsQuery(question);
  if (fq) {
    const kw = db.prepare(`
      SELECT f.rowid AS id FROM chunks_fts f
      JOIN chunks c ON c.id = f.rowid JOIN documents d ON d.id = c.document_id
      WHERE chunks_fts MATCH ? AND c.user_id = ? AND d.status = 'ready' AND c.embed_model = ? ${docFilter}
      ORDER BY bm25(chunks_fts) LIMIT ?
    `).all(fq, userId, embedModelId(), ...params, N) as { id: number }[];
    const simOf = new Map(sims.map(s => [s.r.id, s]));
    kw.forEach(({ id }, i) => {
      const s = simOf.get(id)!;
      const h = byId.get(id) ?? {
        chunkId: id, documentId: s.r.document_id, lineageId: s.r.lineage_id, documentName: s.r.name, version: s.r.version,
        page: s.r.page, text: s.r.text, similarity: s.sim, keywordRank: null, score: 0,
      };
      h.keywordRank = i + 1;
      h.score += 1 / (RRF_K + i + 1);
      byId.set(id, h);
    });
  }
  return [...byId.values()].sort((a, b) => b.score - a.score).slice(0, config.topK);
}
