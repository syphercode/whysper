# AI providers

Whysper's AI features (summarize, smart search, transform, draft) call into
a single seam: `backend/src/services/ai-clients.ts`. The seam exposes one
interface — `AiClient` — and a factory `getAiClient()` that picks the
implementation from environment variables.

Two providers ship today:

| Provider        | When                                                       |
| --------------- | ---------------------------------------------------------- |
| `anthropic`     | Anthropic Cloud. Default. Ceiling defaults to `CONFIDENTIAL`. |
| `openai-compat` | Self-hosted OpenAI-compatible endpoint. Ceiling defaults to `SECRET`. |

The classification ceiling is the highest message classification the AI
will accept context from. Cloud is capped at `CONFIDENTIAL`; sovereign /
on-prem can be lifted to `SECRET` because nothing leaves your network.
An explicit `AI_CLASSIFICATION_CEILING` env var always overrides the
provider default.

## Switching to a self-hosted endpoint

Any server that speaks OpenAI's `/v1/chat/completions` works: vLLM,
Ollama, TGI, llama.cpp's `llama-server`, LM Studio.

### vLLM example

```yaml
# docker-compose.yml — alongside the existing services
vllm:
  image: vllm/vllm-openai:latest
  command: ["--model", "meta-llama/Llama-3.3-70B-Instruct", "--max-model-len", "8192"]
  ports: ["127.0.0.1:8000:8000"]
  deploy:
    resources:
      reservations:
        devices: [{ driver: nvidia, count: all, capabilities: [gpu] }]
```

Then in `deploy/docker/.env`:

```
AI_PROVIDER=openai-compat
AI_BASE_URL=http://vllm:8000/v1
AI_API_KEY=EMPTY
AI_MODEL=meta-llama/Llama-3.3-70B-Instruct
# AI_CLASSIFICATION_CEILING=  # blank → defaults to SECRET
```

### Ollama example

```
AI_PROVIDER=openai-compat
AI_BASE_URL=http://ollama:11434/v1
AI_API_KEY=ollama
AI_MODEL=llama3.3:70b
```

### llama.cpp llama-server

```
AI_PROVIDER=openai-compat
AI_BASE_URL=http://llama-server:8080/v1
AI_API_KEY=EMPTY
AI_MODEL=any-name-you-passed-with--alias
```

## Restart sequence

```bash
docker compose -f deploy/docker/docker-compose.yml up -d --build backend
```

The model field stored in `ai_interactions` audit rows reflects whatever
`AI_MODEL` was set to at request time, regardless of provider.

## Adding a new provider

1. Implement the `AiClient` interface in
   `backend/src/services/ai-clients.ts`.
2. Wire it into `buildAiClient()`.
3. Add an `AI_PROVIDER` enum value in `backend/src/config/index.ts`.

Feature code in `services/ai.ts` does not need to change.
