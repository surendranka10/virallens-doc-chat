import { Router, type Request, type Response, type NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { z } from 'zod';
import type { DB } from './db.js';
import { config } from './config.js';
import { deleteAllUserData } from './ingest.js';

const SESSION_DAYS = 7;
const COOKIE = 'sid';
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express { interface Request { userId?: string } }
}

const creds = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
});

// Small in-memory limiter for login/signup: 10 attempts per 15 minutes per IP+email.
const attempts = new Map<string, { n: number; until: number }>();
function limited(key: string) {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || a.until < now) { attempts.set(key, { n: 1, until: now + 15 * 60_000 }); return false; }
  a.n++;
  return a.n > 10;
}

export function requireUser(db: DB) {
  const find = db.prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?');
  return (req: Request, res: Response, next: NextFunction) => {
    const token = req.cookies?.[COOKIE];
    const row = token ? (find.get(sha256(token), Date.now()) as { user_id: string } | undefined) : undefined;
    if (!row) return res.status(401).json({ error: 'Not signed in' });
    req.userId = row.user_id;
    next();
  };
}

export function authRouter(db: DB) {
  const r = Router();

  const startSession = (res: Response, userId: string) => {
    const token = crypto.randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .run(sha256(token), userId, Date.now() + SESSION_DAYS * 86400_000);
    res.cookie(COOKIE, token, {
      httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: '/',
      maxAge: SESSION_DAYS * 86400_000,
    });
  };

  r.post('/signup', async (req, res) => {
    const p = creds.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: p.error.issues[0].message });
    if (limited(`${req.ip}:${p.data.email}`)) return res.status(429).json({ error: 'Too many attempts, try again later' });
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(p.data.email)) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)')
      .run(id, p.data.email, await bcrypt.hash(p.data.password, 10));
    startSession(res, id);
    res.json({ id, email: p.data.email });
  });

  r.post('/login', async (req, res) => {
    const p = creds.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Invalid email or password' });
    if (limited(`${req.ip}:${p.data.email}`)) return res.status(429).json({ error: 'Too many attempts, try again later' });
    const u = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(p.data.email) as
      { id: string; password_hash: string } | undefined;
    if (!u || !(await bcrypt.compare(p.data.password, u.password_hash))) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    startSession(res, u.id);
    res.json({ id: u.id, email: p.data.email });
  });

  r.post('/logout', (req, res) => {
    const token = req.cookies?.[COOKIE];
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  r.get('/me', requireUser(db), (req, res) => {
    const u = db.prepare('SELECT id, email FROM users WHERE id = ?').get(req.userId);
    res.json(u);
  });

  // Deleting the account removes every document, chunk, chat and session.
  r.delete('/account', requireUser(db), (req, res) => {
    deleteAllUserData(db, req.userId!);
    res.clearCookie(COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  return r;
}
