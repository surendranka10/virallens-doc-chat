import express from 'express';
import cookieParser from 'cookie-parser';
import type { DB } from './db.js';
import { authRouter, requireUser } from './auth.js';
import { documentsRouter } from './routes/documents.js';
import { chatsRouter } from './routes/chats.js';
import { config } from './config.js';

export function createApp(db: DB) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use((_, res, next) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });

  app.get('/api/health', (_, res) => res.json({ ok: true, llm: `${config.llmProvider}:${config.llmModel}`, embeddings: `${config.embedProvider}:${config.embedModel}` }));
  app.use('/api/auth', authRouter(db));
  app.use('/api/documents', requireUser(db), documentsRouter(db));
  app.use('/api/chats', requireUser(db), chatsRouter(db));

  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `File too large (max ${config.maxUploadBytes / 1024 / 1024} MB)` });
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  });
  return app;
}
