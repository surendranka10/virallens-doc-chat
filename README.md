# DocChat: chat with your documents

Sign up, upload your documents (PDF, DOCX, TXT, MD, CSV) and ask questions in plain language.
Every answer cites the document and page it came from. If the documents don't contain the answer,
the app says so.

**Demo video (2.5 min):** [docs/demo.mp4](docs/demo.mp4)

Built from scratch with retrieval-augmented generation (RAG). No RAG framework and no template.
TypeScript throughout: Next.js + Tailwind frontend, Express backend.

---

## Run it

**Prerequisites:** Node 20+, and either [Ollama](https://ollama.com) (free, runs locally) or an API key
for OpenAI, Anthropic or Gemini.

```bash
git clone https://github.com/surendranka10/virallens-doc-chat.git
cd virallens-doc-chat
./start.sh          # or: npm start
```

Then open http://localhost:3000.

`start.sh` creates `.env` from `.env.example`, runs `npm install`, starts Ollama if needed and pulls
the two models (`qwen2.5:7b` for answers, `nomic-embed-text` for embeddings; about 5 GB the first
time), then starts the API (port 4000) and the web app (port 3000).

**Using a hosted model instead** (better answers, no download). Edit `.env` before running (model names are examples; use any current model):

```bash
LLM_PROVIDER=openai      LLM_MODEL=gpt-4o-mini            OPENAI_API_KEY=...
EMBED_PROVIDER=openai    EMBED_MODEL=text-embedding-3-small
# or LLM_PROVIDER=anthropic LLM_MODEL=claude-haiku-5-5 ANTHROPIC_API_KEY=...
#    (Anthropic has no embeddings API: keep EMBED_PROVIDER=ollama or use openai/gemini)
# or LLM_PROVIDER=gemini LLM_MODEL=gemini-2.0-flash EMBED_PROVIDER=gemini EMBED_MODEL=text-embedding-004 GEMINI_API_KEY=...
```

If port 3000 is taken, set `WEB_PORT` in `.env`. Data lives in `./data/app.db` (SQLite).

**Tests**

```bash
npm test                    # unit tests: chunking, tables, citation checks, injection handling
node scripts/e2e.mjs        # end-to-end against the running app (needs the model)
```

The end-to-end script signs up two users and checks the behaviour the brief asks for:
cited table answers, a hidden prompt injection that is not obeyed, "not found" for missing
information, user isolation, version replacement, rejection of identical re-uploads, and that
delete removes the document and the answers built from it. Sample files are in `samples/`.

---

## How it works

```
upload ─► detect type from bytes ─► extract text per page (tables kept as rows)
       ─► scan for text aimed at AI ─► chunk per page / per section ─► embed ─► SQLite
                                                                  (vectors + FTS5 index)
question ─► hybrid search (vectors + BM25, fused with RRF), only this user's ready documents
         ─► gate: nothing relevant? answer "not found" without calling the model
         ─► LLM answers ONLY from numbered sources, citing [n] after every fact
         ─► verify: fix or drop bad citations, check figures, flag uncited claims
         ─► show answer + clickable sources (document, page, passage)
```

**Extraction.** pdf.js returns positioned text fragments. I rebuild lines from their y position and
put ` | ` where the horizontal gap is wider than word spacing, so a table row stays one readable row
(`Annual leave | 21 | Up to 15 days | 14 days`). Wrapped cells ("Days per" / "year") are merged back
into their row by column position. DOCX tables go through mammoth's HTML so cells stay together.
Pages with no text (scans) are reported to the user.

**Chunking.** About 1,200 characters, never across a page (so every citation is one page), new chunk
at section headings, small overlap. If a table is split, its header row is repeated at the top of
the next chunk, so `| 1,200 | 30 days |` never appears without its column names.

**Retrieval.** Vector search catches paraphrases; BM25 keyword search (SQLite FTS5) catches exact
things embeddings blur: clause numbers, codes, names, figures. Results are merged with reciprocal
rank fusion. Every query filters by the signed-in user's id in SQL.

**Answering and checking.** The model gets numbered sources and strict rules (only these sources,
cite every fact, reply `NOT_FOUND` if absent). Then the server checks the answer before anyone sees it:

- citation numbers must point to real sources;
- an answer with no valid citation is turned into "not found", with the closest passages shown;
- each sentence is checked against its cited source. If its figures are only in a different
  retrieved passage, the citation is moved there; stray extra citations are dropped;
- figures that appear in no cited source, and sentences with no citation, are shown as warnings.

**Versions.** Uploading a file with the same name (or using "Upload a new version") creates version
N+1. The old version leaves search at once. When the new one is ready, the old one is deleted in the
same transaction. If the new one fails, the old one comes back. Past answers that cited the old
version are labelled "outdated". Identical re-uploads are rejected.

**Delete.** Removes the document, its chunks, vectors and index rows, and redacts every past answer
built from any version of it (an answer is content taken from the document). SQLite runs with
`secure_delete` so freed pages are zeroed, and the WAL is checkpointed. Original files are never
stored. Deleting the account removes everything.

**Documents written by others.** Each upload gets a short summary ("what is this document?") and a
scan for text aimed at AI ("ignore previous instructions…", hidden white text). Such lines are
withheld from the model and shown to the owner as a warning.

---

## Decisions and trade-offs

| Decision | Why | Cost |
|---|---|---|
| Verify answers in code, not only in the prompt | Users said a wrong answer is worse than none. Prompts reduce errors; checks catch the rest. | Some correct but unusual answers become "not found" or carry a warning. |
| Hybrid search (vectors + BM25) | Contracts and tables are full of exact tokens (clause 9.3, BU-17, 42,500) that embeddings blur. | Two indexes to keep in step (a trigger handles it). |
| SQLite + vectors in a BLOB, cosine in Node | One file, zero setup, one command to run. Fine for one user's documents (thousands of chunks). | Brute-force search per query; does not scale to millions of chunks (move to pgvector). |
| Old version leaves search before the new one is ready | "No answers from the old one" is stricter than "always have an answer". | A few seconds where questions about that document return "not found". |
| Redact past answers when a document is deleted | An answer contains content taken from the document. | Users lose chat history they may have wanted. |
| Don't store original files | Nothing to leak or forget to delete. | No "open the PDF at this page" viewer; sources show the extracted passage. |
| Non-streaming answers | The answer is checked before it is shown; streaming would show unchecked text. | You wait a few seconds with a progress message. |
| Local model by default (Ollama) | Free, private, runs with no key. | A 7B model reasons worse than hosted models (see risks). The provider is one line in `.env`. |
| Sessions in the database, httpOnly cookie, same-origin proxy | Revocable sessions, no tokens in JS, no CORS setup to get wrong. | The web app must proxy `/api`. |

## What I chose not to build, and why

- **OCR for scanned PDFs.** Large dependency and slow; the app tells the user which pages had no text instead of silently ignoring them.
- **Streaming responses.** Conflicts with checking the answer before showing it.
- **Sharing documents or teams.** "Nobody else should ever see them" made single-owner the safe first version.
- **Document viewer with highlights.** Would mean storing originals; the cited passage is shown instead.
- **Email verification and password reset.** Needed before a public launch, not for a first test.
- **A job queue / worker service.** Ingestion runs in an in-process queue; enough for one machine.
- **Re-ranking with a cross-encoder.** Would improve ordering; hybrid search plus checks was the better first spend.

## Biggest risks

1. **Model quality.** With the default local 7B model, answers can still misread a table or miss part
   of a question. The checks catch wrong citations and invented numbers, but not every reasoning
   error with correct numbers (e.g. picking the wrong row as "negative"). For real decisions, use a
   stronger hosted model; the code is the same.
2. **Extraction.** Complex layouts (multi-column pages, merged cells, tables split across pages,
   rotated tables) can still come out scrambled. Bad extraction means confident answers from bad text.
3. **Prompt injection.** Pattern matching catches common phrasing, not every attack. The real
   protection is that the model can only produce text that is then checked and shown as text
   (no tools, no links, no HTML rendering).
4. **Privacy of the AI provider.** With a hosted model, document text is sent to that provider.
   Users must be told; local Ollama avoids it.
5. **Scale.** Brute-force vector search and an in-process queue are single-machine choices.
   One huge upload delays others.
6. **Deletion guarantees.** Data is removed from the database and zeroed on disk, but backups,
   OS-level copies or provider logs (hosted LLMs) are outside the app's control.

---

## Project layout

```
apps/api/src/      Express API
  extract.ts       PDF/DOCX/TXT extraction, table-aware layout
  chunk.ts         page- and section-aware chunking, table header repetition
  ingest.ts        upload pipeline, versions, delete, summaries
  retrieve.ts      hybrid search (vectors + FTS5) with RRF
  answer.ts        prompt, citation checks, figure checks
  safety.ts        prompt-injection patterns and neutralizing
  llm.ts           Ollama / OpenAI / Anthropic / Gemini over fetch
apps/api/test/     unit tests
apps/web/          Next.js + Tailwind UI
scripts/e2e.mjs    end-to-end checks
samples/           test PDFs (tables, a v2, a hidden injection)
CLAUDE.md          rules given to the AI coding agent
docs/AI-SETUP.md   how AI was used, main prompts, where it was wrong
```
