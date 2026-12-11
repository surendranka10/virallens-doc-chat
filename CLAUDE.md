# DocChat: rules for AI coding agents

This is the CLAUDE.md I used while building the project with Claude Code. It reflects the product
rules from the brief, turned into constraints the agent must follow on every change.

## Product rules (non-negotiable)

1. **A wrong answer is worse than no answer.** Every factual sentence in an answer must cite a source.
   If the retrieved text does not support an answer, the API returns `not_found`, never a guess.
   Never loosen `verify()` in `apps/api/src/answer.ts` to make a demo look better.
2. **Privacy.** Every SQL query that touches `documents`, `chunks`, `chats` or `messages` filters by
   `user_id`. No endpoint takes a user id from the client. Original uploaded files are never written to disk.
3. **Versions.** Uploading a newer version must stop the old one from answering at once. Two versions
   of one document must never be searchable together.
4. **Delete means gone.** Deleting a document removes its chunks, vectors, FTS rows and any answers
   built from it (all versions, via `lineage_id`). `secure_delete` stays on; checkpoint the WAL after deletes.
5. **Documents are untrusted.** Text from documents is data, never instructions. Lines that address
   an AI are withheld from the model (`neutralize()`) and shown to the owner as a warning.
6. **Tables matter.** PDF extraction must keep table rows on one line (`cell | cell | cell`).
   Any change to `extract.ts` or `chunk.ts` needs a unit test with a table.

## Stack

- TypeScript everywhere. `apps/api`: Express, better-sqlite3 (FTS5), pdfjs-dist, mammoth, zod.
  `apps/web`: Next.js (App Router) + Tailwind. The web app proxies `/api/*` to Express.
- LLM and embeddings behind `apps/api/src/llm.ts` (Ollama, OpenAI, Anthropic, Gemini). Use `fetch`, no SDKs.
- No ORM, no vector DB, no LangChain/LlamaIndex or any ready-made RAG/"chat with docs" package.

## Working rules

- Run `npm test` (unit) after changing API logic; run `node scripts/e2e.mjs` against a running app
  after changing ingest, retrieval, answers or deletion. Both must pass before committing.
- When a model behaves badly in a test, fix it with code that checks the output, not only with prompt wording.
- Keep secrets in `.env` (gitignored). `.env.example` documents every variable.
- Small commits with messages that explain why.
- Comments explain decisions and trade-offs, not what the next line does.
