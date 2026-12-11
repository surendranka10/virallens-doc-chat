import { openDb } from './db.js';
import { createApp } from './app.js';
import { config } from './config.js';
import { failInterrupted } from './ingest.js';

const db = openDb();
failInterrupted(db);
setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now()), 3600_000).unref();

createApp(db).listen(config.port, '127.0.0.1', () => {
  console.log(`API on http://127.0.0.1:${config.port}  (LLM ${config.llmProvider}:${config.llmModel}, embeddings ${config.embedProvider}:${config.embedModel}, data ${config.dataDir})`);
});
