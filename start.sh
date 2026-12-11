#!/usr/bin/env bash
# One command: installs, prepares the local AI models (if using Ollama), starts API + web.
set -euo pipefail
cd "$(dirname "$0")"

[ -f .env ] || { cp .env.example .env; echo "Created .env from .env.example"; }
set -a; source .env; set +a

node -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)' || { echo "Node 20+ required"; exit 1; }
[ -d node_modules ] || npm install

if [ "${LLM_PROVIDER:-ollama}" = "ollama" ] || [ "${EMBED_PROVIDER:-ollama}" = "ollama" ]; then
  command -v ollama >/dev/null || { echo "Ollama not found. Install from https://ollama.com, or set OpenAI/Anthropic/Gemini keys in .env."; exit 1; }
  curl -sf "${OLLAMA_URL:-http://127.0.0.1:11434}/api/tags" >/dev/null || { echo "Starting ollama serve…"; (ollama serve >/dev/null 2>&1 &); sleep 3; }
  [ "${LLM_PROVIDER:-ollama}" = "ollama" ] && ollama pull "${LLM_MODEL:-qwen2.5:7b}"
  [ "${EMBED_PROVIDER:-ollama}" = "ollama" ] && ollama pull "${EMBED_MODEL:-nomic-embed-text}"
fi

echo "Open http://localhost:${WEB_PORT:-3000}"
exec npx concurrently -k -n api,web -c blue,green \
  "npm run start -w apps/api" \
  "npm run dev -w apps/web -- -p ${WEB_PORT:-3000}"
