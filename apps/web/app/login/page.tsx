'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';

export default function Login() {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await api(`/auth/${mode}`, { method: 'POST', body: JSON.stringify({ email, password }) });
      router.replace('/');
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <main className="min-h-full grid place-items-center bg-gray-50 px-4">
      <div className="w-full max-w-sm">
        <h1 className="text-2xl font-semibold">DocChat</h1>
        <p className="mt-1 text-sm text-muted">Ask questions about your own documents. Every answer shows where it came from.</p>
        <form onSubmit={submit} className="mt-6 space-y-3 rounded-xl border border-line bg-white p-6 shadow-sm">
          <h2 className="font-medium">{mode === 'login' ? 'Sign in' : 'Create an account'}</h2>
          <label className="block text-sm">Email
            <input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)}
              className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none focus:border-brand" />
          </label>
          <label className="block text-sm">Password
            <input type="password" required minLength={8} autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password} onChange={e => setPassword(e.target.value)}
              className="mt-1 w-full rounded-md border border-line px-3 py-2 outline-none focus:border-brand" />
          </label>
          {mode === 'signup' && <p className="text-xs text-muted">At least 8 characters.</p>}
          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          <button disabled={busy} className="w-full rounded-md bg-brand py-2 text-sm font-medium text-white disabled:opacity-60">
            {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
          <button type="button" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError(''); }}
            className="w-full text-sm text-brand">
            {mode === 'login' ? "No account? Create one" : 'Have an account? Sign in'}
          </button>
        </form>
      </div>
    </main>
  );
}
