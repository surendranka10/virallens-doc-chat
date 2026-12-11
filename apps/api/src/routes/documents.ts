import { Router } from 'express';
import multer from 'multer';
import type { DB } from '../db.js';
import { config } from '../config.js';
import { createUpload, hardDeleteDocument, type DocRow } from '../ingest.js';
import { detectType, UnsupportedFileError } from '../extract.js';

const publicDoc = (d: DocRow) => ({
  id: d.id, name: d.name, version: d.version, status: d.status, error: d.error,
  pages: d.pages, chunkCount: d.chunk_count, size: d.size, summary: d.summary,
  warnings: JSON.parse(d.warnings), replacesId: d.replaces_id, createdAt: d.created_at, updatedAt: d.updated_at,
});

export function documentsRouter(db: DB) {
  const r = Router();
  // Memory storage: the original file is never written to disk. Only extracted chunks are kept.
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });

  r.get('/', (req, res) => {
    const rows = db.prepare(`SELECT * FROM documents WHERE user_id = ? AND status != 'superseded' ORDER BY created_at DESC`).all(req.userId) as DocRow[];
    res.json(rows.map(publicDoc));
  });

  r.post('/', upload.single('file'), (req, res) => {
    const f = req.file;
    if (!f) return res.status(400).json({ error: 'No file uploaded' });
    // multer decodes the filename as latin1; restore UTF-8 names.
    const name = Buffer.from(f.originalname, 'latin1').toString('utf8').slice(0, 200);
    try {
      detectType(f.buffer, name);
      const doc = createUpload(db, req.userId!, { name, buf: f.buffer }, (req.body?.replaceId as string) || undefined);
      res.status(202).json(publicDoc(doc));
    } catch (e: any) {
      if (e instanceof UnsupportedFileError) return res.status(415).json({ error: e.message });
      res.status(e.status ?? 500).json({ error: e.message });
    }
  });

  r.delete('/:id', (req, res) => {
    const ok = hardDeleteDocument(db, req.userId!, req.params.id);
    if (!ok) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  });

  return r;
}
