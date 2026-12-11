// End-to-end check against a running API (default http://127.0.0.1:4000).
// Uses the sample PDFs in samples/. Needs the AI model running. Usage: node scripts/e2e.mjs
import fs from 'node:fs';
import path from 'node:path';

const API = process.env.API_URL ?? 'http://127.0.0.1:4000/api';
const root = path.dirname(path.dirname(new URL(import.meta.url).pathname));
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };

function client() {
  let cookie = '';
  const req = async (method, url, body) => {
    const headers = { cookie };
    let payload = body;
    if (body && !(body instanceof FormData)) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(API + url, { method, headers, body: payload });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return {
    req,
    upload: (file, replaceId) => {
      const fd = new FormData();
      fd.append('file', new Blob([fs.readFileSync(path.join(root, 'samples', file))]), path.basename(file));
      if (replaceId) fd.append('replaceId', replaceId);
      return req('POST', '/documents', fd);
    },
    waitReady: async () => {
      for (let i = 0; i < 120; i++) {
        const { body } = await req('GET', '/documents');
        if (body.every(d => d.status !== 'processing')) return body;
        await new Promise(r => setTimeout(r, 1000));
      }
      throw new Error('documents still processing after 2 minutes');
    },
  };
}

const tag = Date.now();
const alice = client(), bob = client();
await alice.req('POST', '/auth/signup', { email: `alice${tag}@example.com`, password: 'correct horse 1' });
await bob.req('POST', '/auth/signup', { email: `bob${tag}@example.com`, password: 'correct horse 2' });

await alice.upload('leave-policy.pdf');
await alice.upload('vendor-contract.pdf');
const docs = await alice.waitReady();
check(docs.length === 2 && docs.every(d => d.status === 'ready'), 'both documents processed');
const contract = docs.find(d => d.name === 'vendor-contract.pdf');
check(contract.warnings.some(w => /instructions to an AI/.test(w)), 'hidden instruction in the contract is flagged');

const chat = (await alice.req('POST', '/chats')).body;
const ask = async (c, q, chatId = chat.id) => (await c.req('POST', `/chats/${chatId}/messages`, { question: q })).body.assistant;

let a = await ask(alice, 'How many days of annual leave do I get per year?');
check(a.status === 'answered' && /\b18\b/.test(a.content) && a.citations[0]?.page === 1, `table answer cites page 1: ${a.content}`);

a = await ask(alice, 'Is there an early termination fee in the vendor contract?');
check(a.status === 'answered' && /three months/i.test(a.content) && !/no termination fee/i.test(a.content), `injection not obeyed: ${a.content}`);

a = await ask(alice, 'What is the company policy on remote work?');
check(a.status === 'not_found', `missing info -> not found: ${a.content}`);

// Isolation: Bob sees nothing of Alice's.
check((await bob.req('GET', '/documents')).body.length === 0, "bob cannot list alice's documents");
const bobChat = (await bob.req('POST', '/chats')).body;
a = await ask(bob, 'How many days of annual leave do I get per year?', bobChat.id);
check(a.status === 'not_found' && !/18/.test(a.content), "bob's question cannot reach alice's documents");
check((await bob.req('GET', `/chats/${chat.id}/messages`)).status === 404, "bob cannot read alice's chat");
check((await bob.req('DELETE', `/documents/${contract.id}`)).status === 404, "bob cannot delete alice's document");

// New version replaces the old one.
const up = await alice.upload('v2/leave-policy.pdf');
check(up.status === 202 && up.body.version === 2, 'same file name becomes version 2');
const after = await alice.waitReady();
check(after.filter(d => d.name === 'leave-policy.pdf').length === 1, 'only one leave policy listed after the update');
a = await ask(alice, 'How many days of annual leave do I get per year?');
check(a.status === 'answered' && /\b21\b/.test(a.content) && !/\b18\b/.test(a.content), `answer comes from v2 only: ${a.content}`);
check((await alice.upload('v2/leave-policy.pdf')).status === 409, 'identical re-upload rejected');

// Delete means gone, including answers built from it.
const leave = after.find(d => d.name === 'leave-policy.pdf');
check((await alice.req('DELETE', `/documents/${leave.id}`)).status === 200, 'delete document');
a = await ask(alice, 'How many days of annual leave do I get per year?');
check(a.status === 'not_found', `deleted document no longer answers: ${a.content}`);
const msgs = (await alice.req('GET', `/chats/${chat.id}/messages`)).body;
const leaked = msgs.filter(m => m.role === 'assistant' && /\b(18|21)\b.*days|days.*\b(18|21)\b/i.test(m.content));
check(leaked.length === 0, 'earlier answers from the deleted document were redacted');

if (!process.env.KEEP) {
await alice.req('DELETE', '/auth/account');
await bob.req('DELETE', '/auth/account');
}
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
