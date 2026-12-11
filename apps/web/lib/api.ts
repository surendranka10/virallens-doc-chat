export interface Doc {
  id: string; name: string; version: number; status: 'processing' | 'ready' | 'failed';
  error: string | null; pages: number | null; chunkCount: number; size: number | null;
  summary: string | null; warnings: string[]; replacesId: string | null; createdAt: string;
}
export interface Citation {
  n: number; documentId: string; documentName: string; version: number; page: number | null;
  snippet: string; outdated?: string;
}
export interface Message {
  id: string; role: 'user' | 'assistant'; content: string;
  status: 'answered' | 'not_found' | 'redacted' | 'error' | null;
  citations: Citation[]; warnings: string[]; nearest?: Citation[]; createdAt: string;
}
export interface Chat { id: string; title: string; createdAt: string }

export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.body && !(init.body instanceof FormData)) headers['content-type'] = 'application/json';
  const res = await fetch(`/api${path}`, { ...init, headers: { ...headers, ...(init.headers as any) }, credentials: 'same-origin' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`);
  return body as T;
}
