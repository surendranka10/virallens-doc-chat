'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiError, type Chat, type Citation, type Doc, type Message } from '@/lib/api';

const ACCEPT = '.pdf,.docx,.txt,.md,.csv';

export default function Home() {
  const router = useRouter();
  const [me, setMe] = useState<{ email: string } | null>(null);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [scope, setScope] = useState<string>('all');
  const [notice, setNotice] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  // Set when we create a chat ourselves while asking; its messages arrive with the answer, so skip the reload.
  const skipLoad = useRef<string | null>(null);

  useEffect(() => {
    if (notice?.kind !== 'info') return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const guard = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 401) router.replace('/login');
    else setNotice({ kind: 'error', text: (e as Error).message });
  }, [router]);

  const loadDocs = useCallback(() => api<Doc[]>('/documents').then(setDocs).catch(guard), [guard]);
  const loadChats = useCallback(() => api<Chat[]>('/chats').then(setChats).catch(guard), [guard]);

  useEffect(() => {
    api<{ email: string }>('/auth/me').then(u => { setMe(u); loadDocs(); loadChats(); }).catch(guard);
  }, [guard, loadDocs, loadChats]);

  // Poll while anything is processing (and briefly after, to pick up the summary).
  const pending = docs.some(d => d.status === 'processing' || (d.status === 'ready' && !d.summary && Date.now() - Date.parse(d.createdAt + 'Z') < 120_000));
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(loadDocs, 2000);
    return () => clearInterval(t);
  }, [pending, loadDocs]);

  useEffect(() => {
    if (!chatId) { setMessages([]); return; }
    if (skipLoad.current === chatId) { skipLoad.current = null; return; }
    api<Message[]>(`/chats/${chatId}/messages`).then(setMessages).catch(guard);
  }, [chatId, guard]);

  async function upload(files: FileList | null, replaceId?: string) {
    if (!files?.length) return;
    for (const f of Array.from(files)) {
      const fd = new FormData();
      fd.append('file', f);
      if (replaceId) fd.append('replaceId', replaceId);
      try {
        const d = await api<Doc>('/documents', { method: 'POST', body: fd });
        setNotice({ kind: 'info', text: d.version > 1 ? `"${d.name}" is being processed as version ${d.version}. The previous version is no longer used for answers.` : `"${d.name}" is being processed.` });
      } catch (e) { guard(e); }
    }
    loadDocs();
  }

  async function remove(d: Doc) {
    if (!confirm(d.status === 'processing' ? `Cancel processing and delete "${d.name}"?` : `Delete "${d.name}"?\n\nThis permanently removes the document, everything extracted from it, and any answers that were based on it.`)) return;
    try {
      await api(`/documents/${d.id}`, { method: 'DELETE' });
      if (scope === d.id) setScope('all');
      await loadDocs();
      if (chatId) setMessages(await api<Message[]>(`/chats/${chatId}/messages`));
    } catch (e) { guard(e); }
  }

  async function newChat(fromAsk = false) {
    const c = await api<Chat>('/chats', { method: 'POST' });
    await loadChats();
    if (fromAsk) skipLoad.current = c.id;
    setChatId(c.id);
    return c.id;
  }

  async function deleteChat(id: string) {
    if (!confirm('Delete this conversation?')) return;
    await api(`/chats/${id}`, { method: 'DELETE' }).catch(guard);
    if (id === chatId) setChatId(null);
    loadChats();
  }

  async function logout() {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    router.replace('/login');
  }

  async function deleteAccount() {
    if (!confirm('Delete your account and ALL documents and conversations? This cannot be undone.')) return;
    await api('/auth/account', { method: 'DELETE' }).catch(guard);
    router.replace('/login');
  }

  if (!me) return <div className="grid h-full place-items-center text-muted">Loading…</div>;
  const ready = docs.filter(d => d.status === 'ready');

  return (
    <div className="flex h-full">
      <aside className="flex w-80 shrink-0 flex-col border-r border-line bg-gray-50">
        <div className="flex items-center justify-between px-4 py-3">
          <span className="font-semibold">DocChat</span>
          <AccountMenu email={me.email} onLogout={logout} onDelete={deleteAccount} />
        </div>
        <UploadBox onFiles={f => upload(f)} />
        <div className="flex-1 overflow-y-auto px-3 pb-3">
          <h3 className="px-1 pt-3 pb-1 text-xs font-medium uppercase tracking-wide text-muted">Documents ({docs.length})</h3>
          {docs.length === 0 && <p className="px-1 text-sm text-muted">No documents yet. Upload a PDF, Word file or text file to start.</p>}
          <ul className="space-y-2">{docs.map(d => <DocItem key={d.id} d={d} onDelete={() => remove(d)} onReplace={f => upload(f, d.id)} />)}</ul>
          <div className="mt-5 flex items-center justify-between px-1 pb-1">
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted">Conversations</h3>
            <button onClick={() => newChat()} className="text-xs text-brand">+ New</button>
          </div>
          <ul>
            {chats.map(c => (
              <li key={c.id} className={`group flex items-center rounded-md px-2 py-1.5 text-sm ${c.id === chatId ? 'bg-white shadow-sm' : 'hover:bg-white'}`}>
                <button className="flex-1 truncate text-left" onClick={() => setChatId(c.id)}>{c.title}</button>
                <button onClick={() => deleteChat(c.id)} className="ml-2 hidden text-xs text-muted hover:text-red-600 group-hover:block" aria-label="Delete conversation">✕</button>
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        {notice && (
          <div className={`flex items-start justify-between gap-3 border-b px-6 py-2 text-sm ${notice.kind === 'error' ? 'border-red-200 bg-red-50 text-red-700' : 'border-blue-100 bg-blue-50 text-blue-800'}`}>
            <span>{notice.text}</span><button onClick={() => setNotice(null)} aria-label="Dismiss">✕</button>
          </div>
        )}
        <Conversation
          messages={messages} hasDocs={ready.length > 0} docs={ready} scope={scope} setScope={setScope}
          onAsk={async q => {
            const id = chatId ?? await newChat(true);
            const temp: Message = { id: 'pending', role: 'user', content: q, status: null, citations: [], warnings: [], createdAt: '' };
            setMessages(m => [...m, temp]);
            try {
              const r = await api<{ user: Message; assistant: Message }>(`/chats/${id}/messages`, {
                method: 'POST', body: JSON.stringify({ question: q, documentIds: scope === 'all' ? undefined : [scope] }),
              });
              setMessages(m => [...m.filter(x => x.id !== 'pending'), r.user, r.assistant]);
              loadChats();
            } catch (e) { setMessages(m => m.filter(x => x.id !== 'pending')); guard(e); }
          }}
        />
      </main>
    </div>
  );
}

function AccountMenu({ email, onLogout, onDelete }: { email: string; onLogout: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} className="max-w-40 truncate text-xs text-muted hover:text-ink">{email} ▾</button>
      {open && (
        <div className="absolute right-0 z-10 mt-1 w-44 rounded-md border border-line bg-white py-1 text-sm shadow-lg">
          <button onClick={onLogout} className="block w-full px-3 py-1.5 text-left hover:bg-gray-50">Sign out</button>
          <button onClick={onDelete} className="block w-full px-3 py-1.5 text-left text-red-600 hover:bg-red-50">Delete account</button>
        </div>
      )}
    </div>
  );
}

function UploadBox({ onFiles }: { onFiles: (f: FileList | null) => void }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); onFiles(e.dataTransfer.files); }}
      onClick={() => input.current?.click()}
      className={`mx-3 cursor-pointer rounded-lg border-2 border-dashed px-3 py-4 text-center text-sm ${over ? 'border-brand bg-blue-50' : 'border-gray-300 bg-white hover:border-brand'}`}>
      <p className="font-medium">Upload documents</p>
      <p className="text-xs text-muted">PDF, DOCX, TXT, MD, CSV. Same file name = new version</p>
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={e => { onFiles(e.target.files); e.target.value = ''; }} />
    </div>
  );
}

function DocItem({ d, onDelete, onReplace }: { d: Doc; onDelete: () => void; onReplace: (f: FileList | null) => void }) {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <li className="rounded-lg border border-line bg-white p-2.5 text-sm">
      <div className="flex items-start gap-2">
        <button onClick={() => setOpen(!open)} className="min-w-0 flex-1 text-left">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-medium" title={d.name}>{d.name}</span>
            {d.version > 1 && <span className="shrink-0 rounded bg-gray-100 px-1 text-[10px] text-muted">v{d.version}</span>}
            {d.warnings.length > 0 && <span className="shrink-0 text-amber-600" title="Has warnings">⚠</span>}
          </div>
          <div className="text-xs text-muted">
            {d.status === 'processing' && <span className="text-blue-700">Processing…</span>}
            {d.status === 'failed' && <span className="text-red-600">Failed</span>}
            {d.status === 'ready' && <>{d.pages ? `${d.pages} page${d.pages > 1 ? 's' : ''} · ` : ''}{d.chunkCount} passages</>}
          </div>
        </button>
        {(
          <button onClick={onDelete} className="text-xs text-muted hover:text-red-600" aria-label={`Delete ${d.name}`}>Delete</button>
        )}
      </div>
      {d.status === 'failed' && <p className="mt-1 text-xs text-red-600">{d.error}</p>}
      {open && (
        <div className="mt-2 space-y-2 border-t border-line pt-2 text-xs">
          {d.summary ? <p className="whitespace-pre-line text-gray-700">{d.summary}</p>
            : d.status === 'ready' && <p className="text-muted">Writing summary…</p>}
          {d.warnings.map((w, i) => <p key={i} className="rounded bg-amber-50 p-1.5 text-amber-800">{w}</p>)}
          {d.status === 'ready' && (
            <>
              <button onClick={() => input.current?.click()} className="text-brand">Upload a new version…</button>
              <input ref={input} type="file" accept={ACCEPT} hidden onChange={e => { onReplace(e.target.files); e.target.value = ''; }} />
            </>
          )}
        </div>
      )}
    </li>
  );
}

function Conversation({ messages, hasDocs, docs, scope, setScope, onAsk }: {
  messages: Message[]; hasDocs: boolean; docs: Doc[]; scope: string; setScope: (s: string) => void; onAsk: (q: string) => Promise<void>;
}) {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, busy]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = q.trim();
    if (!text || busy) return;
    setQ(''); setBusy(true);
    try { await onAsk(text); } finally { setBusy(false); }
  }

  return (
    <>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-6 px-6 py-8">
          {messages.length === 0 && (
            <div className="pt-16 text-center text-muted">
              <p className="text-lg text-ink">{hasDocs ? 'Ask a question about your documents' : 'Upload a document to begin'}</p>
              <p className="mt-2 text-sm">Answers come only from your documents and cite the page they came from. If the answer isn&apos;t there, you&apos;ll be told so.</p>
            </div>
          )}
          {messages.map(m => m.role === 'user'
            ? <div key={m.id} className="flex justify-end"><div className="max-w-[80%] whitespace-pre-wrap rounded-2xl bg-brand px-4 py-2 text-white">{m.content}</div></div>
            : <AssistantMessage key={m.id} m={m} />)}
          {busy && <div className="text-sm text-muted">Searching your documents and checking the answer…</div>}
          <div ref={end} />
        </div>
      </div>
      <form onSubmit={submit} className="border-t border-line bg-white px-6 py-4">
        <div className="mx-auto flex max-w-3xl flex-col gap-2">
          <div className="flex items-center gap-2 text-xs text-muted">
            <span>Search in</span>
            <select value={scope} onChange={e => setScope(e.target.value)} className="rounded border border-line bg-white px-2 py-1 text-ink">
              <option value="all">All documents</option>
              {docs.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div className="flex gap-2">
            <textarea value={q} onChange={e => setQ(e.target.value)} rows={2} maxLength={2000}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(e); } }}
              placeholder={hasDocs ? 'e.g. What is the notice period for termination?' : 'Upload a document first'}
              disabled={!hasDocs} className="flex-1 resize-none rounded-lg border border-line px-3 py-2 outline-none focus:border-brand disabled:bg-gray-50" />
            <button disabled={!hasDocs || busy || !q.trim()} className="rounded-lg bg-brand px-4 text-sm font-medium text-white disabled:opacity-50">Ask</button>
          </div>
        </div>
      </form>
    </>
  );
}

/** Answer text is rendered as plain text (React escapes it); only [n] markers become buttons. */
function AssistantMessage({ m }: { m: Message }) {
  const [active, setActive] = useState<number | null>(null);
  const [showNearest, setShowNearest] = useState(false);
  const parts = m.content.split(/(\[\d+\])/g);
  const byN = new Map(m.citations.map(c => [c.n, c]));
  const tone = m.status === 'answered' ? 'border-line bg-white'
    : m.status === 'not_found' ? 'border-gray-200 bg-gray-50'
    : m.status === 'redacted' ? 'border-gray-200 bg-gray-50 italic text-muted'
    : 'border-red-200 bg-red-50 text-red-700';

  return (
    <div className={`rounded-2xl border px-4 py-3 ${tone}`}>
      <div className="whitespace-pre-wrap leading-relaxed">
        {parts.map((p, i) => {
          const n = p.match(/^\[(\d+)\]$/)?.[1];
          if (!n || !byN.has(Number(n))) return <span key={i}>{p}</span>;
          return (
            <button key={i} onClick={() => setActive(active === Number(n) ? null : Number(n))}
              className={`mx-0.5 rounded px-1 align-super text-[11px] font-semibold ${active === Number(n) ? 'bg-brand text-white' : 'bg-blue-100 text-brand'}`}>
              {n}
            </button>
          );
        })}
      </div>
      {m.warnings.map((w, i) => <p key={i} className="mt-2 rounded bg-amber-50 p-2 text-sm text-amber-800">⚠ {w}</p>)}
      {m.citations.length > 0 && (
        <div className="mt-3 space-y-1.5 border-t border-line pt-2">
          {m.citations.map(c => <SourceCard key={c.n} c={c} open={active === c.n} onToggle={() => setActive(active === c.n ? null : c.n)} />)}
        </div>
      )}
      {m.status === 'not_found' && (m.nearest?.length ?? 0) > 0 && (
        <div className="mt-2 text-sm">
          <button onClick={() => setShowNearest(!showNearest)} className="text-brand">{showNearest ? 'Hide' : 'Show'} the closest passages I found</button>
          {showNearest && <div className="mt-2 space-y-1.5">{m.nearest!.map(c => <SourceCard key={c.n} c={c} open onToggle={() => {}} plain />)}</div>}
        </div>
      )}
    </div>
  );
}

function SourceCard({ c, open: openProp, onToggle: toggleProp, plain }: { c: Citation; open: boolean; onToggle: () => void; plain?: boolean }) {
  const [own, setOwn] = useState(false);
  const open = plain ? own : openProp;
  const onToggle = plain ? () => setOwn(!own) : toggleProp;
  return (
    <div className="text-sm">
      <button onClick={onToggle} className="flex w-full items-center gap-2 text-left text-xs text-muted hover:text-ink">
        {!plain && <span className="rounded bg-blue-100 px-1 font-semibold text-brand">{c.n}</span>}
        <span className="truncate font-medium text-ink">{c.documentName}</span>
        <span>{c.page ? `page ${c.page}` : 'excerpt'}{c.version > 1 ? ` · v${c.version}` : ''}</span>
        {c.outdated && <span className="text-amber-700">· outdated</span>}
      </button>
      {open && (
        <div className="mt-1 rounded-md border border-line bg-gray-50 p-2">
          {c.outdated && <p className="mb-1 text-xs text-amber-700">{c.outdated}</p>}
          <pre className="whitespace-pre-wrap font-sans text-xs text-gray-700">{c.snippet}</pre>
        </div>
      )}
    </div>
  );
}
