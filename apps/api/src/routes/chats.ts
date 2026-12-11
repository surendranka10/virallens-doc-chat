import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import type { DB } from '../db.js';
import { retrieve } from '../retrieve.js';
import { answerQuestion } from '../answer.js';
import { AiUnavailableError } from '../llm.js';

const publicMsg = (m: any) => ({
  id: m.id, role: m.role, content: m.content, status: m.status,
  citations: JSON.parse(m.citations), warnings: JSON.parse(m.warnings), createdAt: m.created_at,
});

const ask = z.object({
  question: z.string().trim().min(1).max(2000),
  documentIds: z.array(z.string()).max(50).optional(),
});

export function chatsRouter(db: DB) {
  const r = Router();
  const ownChat = (id: string, userId: string) => db.prepare('SELECT * FROM chats WHERE id = ? AND user_id = ?').get(id, userId) as any;

  r.get('/', (req, res) => {
    res.json(db.prepare('SELECT id, title, created_at AS createdAt FROM chats WHERE user_id = ? ORDER BY created_at DESC').all(req.userId));
  });

  r.post('/', (req, res) => {
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO chats (id, user_id, title) VALUES (?, ?, ?)').run(id, req.userId, 'New chat');
    res.json({ id, title: 'New chat' });
  });

  r.delete('/:id', (req, res) => {
    const c = db.prepare('DELETE FROM chats WHERE id = ? AND user_id = ?').run(req.params.id, req.userId);
    res.status(c.changes ? 200 : 404).json({ ok: !!c.changes });
  });

  r.get('/:id/messages', (req, res) => {
    if (!ownChat(req.params.id, req.userId!)) return res.status(404).json({ error: 'Not found' });
    const rows = db.prepare('SELECT * FROM messages WHERE chat_id = ? AND user_id = ? ORDER BY created_at, rowid').all(req.params.id, req.userId);
    res.json(rows.map(publicMsg));
  });

  r.post('/:id/messages', async (req, res) => {
    const chatRow = ownChat(req.params.id, req.userId!);
    if (!chatRow) return res.status(404).json({ error: 'Not found' });
    const p = ask.safeParse(req.body);
    if (!p.success) return res.status(400).json({ error: 'Question must be 1-2000 characters' });
    const { question, documentIds } = p.data;
    const userId = req.userId!;

    const prev = db.prepare(`SELECT role, content, status FROM messages WHERE chat_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 4`).all(chatRow.id) as any[];
    const history: { q: string; a: string }[] = [];
    for (let i = prev.length - 1; i > 0; i--) {
      if (prev[i].role === 'user' && prev[i - 1].role === 'assistant' && prev[i - 1].status === 'answered') {
        history.push({ q: prev[i].content, a: prev[i - 1].content.slice(0, 600) });
      }
    }

    const userMsg = { id: crypto.randomUUID(), chat_id: chatRow.id, user_id: userId, role: 'user', content: question, status: null, citations: '[]', warnings: '[]' };
    db.prepare('INSERT INTO messages (id, chat_id, user_id, role, content, status, citations, warnings) VALUES (@id, @chat_id, @user_id, @role, @content, @status, @citations, @warnings)').run(userMsg);
    if (chatRow.title === 'New chat') db.prepare('UPDATE chats SET title = ? WHERE id = ?').run(question.slice(0, 60), chatRow.id);

    let answer;
    try {
      // Short follow-ups ("and for part-time staff?") are searched together with the previous question.
      const last = history[history.length - 1];
      const searchText = last && question.split(/\s+/).length < 8 ? `${last.q} ${question}` : question;
      const hits = await retrieve(db, userId, searchText, documentIds);
      answer = await answerQuestion(question, hits, history);
    } catch (e) {
      const msg = e instanceof AiUnavailableError ? `The AI model is unavailable right now (${e.message}). Nothing was answered.` : 'Something went wrong answering this question.';
      if (!(e instanceof AiUnavailableError)) console.error(e);
      answer = { status: 'error' as const, content: msg, citations: [], warnings: [] };
    }
    const am = {
      id: crypto.randomUUID(), chat_id: chatRow.id, user_id: userId, role: 'assistant', content: answer.content,
      status: answer.status, citations: JSON.stringify(answer.citations), warnings: JSON.stringify(answer.warnings),
    };
    db.prepare('INSERT INTO messages (id, chat_id, user_id, role, content, status, citations, warnings) VALUES (@id, @chat_id, @user_id, @role, @content, @status, @citations, @warnings)').run(am);
    res.json({
      user: publicMsg({ ...userMsg, created_at: new Date().toISOString() }),
      assistant: { ...publicMsg({ ...am, created_at: new Date().toISOString() }), nearest: (answer as any).nearest ?? [] },
    });
  });

  return r;
}
