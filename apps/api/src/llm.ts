import { config } from './config.js';

export class AiUnavailableError extends Error {}

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

async function post(url: string, body: unknown, headers: Record<string, string> = {}, timeoutMs = 180_000) {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new AiUnavailableError(`AI provider unreachable (${new URL(url).host}): ${(e as Error).message}`);
  }
  if (!res.ok) {
    const text = (await res.text()).slice(0, 300);
    throw new AiUnavailableError(`AI provider error ${res.status}: ${text}`);
  }
  return res.json() as Promise<any>;
}

/** Deterministic-ish completion. temperature 0: we want the same grounded answer every time. */
export async function chat(messages: ChatMessage[], opts: { maxTokens?: number } = {}): Promise<string> {
  const maxTokens = opts.maxTokens ?? 800;
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  const rest = messages.filter(m => m.role !== 'system');

  switch (config.llmProvider) {
    case 'ollama': {
      const j = await post(`${config.ollamaUrl}/api/chat`, {
        model: config.llmModel, messages, stream: false,
        options: { temperature: 0, num_predict: maxTokens, num_ctx: 8192 },
      });
      return j.message?.content ?? '';
    }
    case 'openai': {
      const j = await post(`${config.openaiBaseUrl}/chat/completions`,
        { model: config.llmModel, messages, temperature: 0, max_tokens: maxTokens },
        { authorization: `Bearer ${config.openaiKey}` });
      return j.choices?.[0]?.message?.content ?? '';
    }
    case 'anthropic': {
      const j = await post('https://api.anthropic.com/v1/messages',
        { model: config.llmModel, system, messages: rest, temperature: 0, max_tokens: maxTokens },
        { 'x-api-key': config.anthropicKey, 'anthropic-version': '2023-06-01' });
      return (j.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
    }
    case 'gemini': {
      const j = await post(
        `https://generativelanguage.googleapis.com/v1beta/models/${config.llmModel}:generateContent`,
        {
          systemInstruction: { parts: [{ text: system }] },
          contents: rest.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
          generationConfig: { temperature: 0, maxOutputTokens: maxTokens },
        },
        { 'x-goog-api-key': config.geminiKey });
      return j.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('') ?? '';
    }
  }
  throw new Error(`Unknown LLM_PROVIDER ${config.llmProvider}`);
}

function normalize(v: number[]): Float32Array {
  const out = Float32Array.from(v);
  let n = 0;
  for (const x of out) n += x * x;
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= n;
  return out;
}

/**
 * Embed texts. kind matters for nomic-embed-text, which was trained with task prefixes:
 * documents and queries live in slightly different regions without them.
 */
export async function embed(texts: string[], kind: 'document' | 'query'): Promise<Float32Array[]> {
  const out: Float32Array[] = [];
  const BATCH = 32;
  for (let i = 0; i < texts.length; i += BATCH) {
    const batch = texts.slice(i, i + BATCH);
    let vecs: number[][];
    switch (config.embedProvider) {
      case 'ollama': {
        const prefix = config.embedModel.includes('nomic') ? (kind === 'query' ? 'search_query: ' : 'search_document: ') : '';
        const j = await post(`${config.ollamaUrl}/api/embed`, { model: config.embedModel, input: batch.map(t => prefix + t) });
        vecs = j.embeddings;
        break;
      }
      case 'openai': {
        const j = await post(`${config.openaiBaseUrl}/embeddings`, { model: config.embedModel, input: batch },
          { authorization: `Bearer ${config.openaiKey}` });
        vecs = j.data.map((d: any) => d.embedding);
        break;
      }
      case 'gemini': {
        const j = await post(
          `https://generativelanguage.googleapis.com/v1beta/models/${config.embedModel}:batchEmbedContents`,
          { requests: batch.map(t => ({
            model: `models/${config.embedModel}`, content: { parts: [{ text: t }] },
            taskType: kind === 'query' ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT',
          })) },
          { 'x-goog-api-key': config.geminiKey });
        vecs = j.embeddings.map((e: any) => e.values);
        break;
      }
      default: throw new Error(`Unknown EMBED_PROVIDER ${config.embedProvider}`);
    }
    out.push(...vecs.map(normalize));
  }
  return out;
}

export const embedModelId = () => `${config.embedProvider}:${config.embedModel}`;
