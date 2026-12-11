import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const env = (k: string, d = '') => process.env[k] ?? d;

export const config = {
  port: Number(env('API_PORT', '4000')),
  dataDir: path.resolve(repoRoot, env('DATA_DIR', './data')),
  cookieSecure: env('COOKIE_SECURE', 'false') === 'true',
  maxUploadBytes: Number(env('MAX_UPLOAD_MB', '25')) * 1024 * 1024,

  llmProvider: env('LLM_PROVIDER', 'ollama') as 'ollama' | 'openai' | 'anthropic' | 'gemini',
  llmModel: env('LLM_MODEL', 'qwen2.5:7b'),
  embedProvider: env('EMBED_PROVIDER', 'ollama') as 'ollama' | 'openai' | 'gemini',
  embedModel: env('EMBED_MODEL', 'nomic-embed-text'),

  ollamaUrl: env('OLLAMA_URL', 'http://127.0.0.1:11434'),
  openaiKey: env('OPENAI_API_KEY'),
  openaiBaseUrl: env('OPENAI_BASE_URL', 'https://api.openai.com/v1'),
  anthropicKey: env('ANTHROPIC_API_KEY'),
  geminiKey: env('GEMINI_API_KEY'),

  // Retrieval tuning
  chunkChars: 1200,
  chunkOverlapChars: 200,
  topK: 6,
  candidatesPerRetriever: 20,
  // Below this cosine similarity, with no keyword hit either, we answer "not found"
  // without asking the model at all.
  minSimilarity: Number(env('MIN_SIMILARITY', '0.45')),
};
