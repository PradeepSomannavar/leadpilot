# Wave 3 — Multimodal Agent Model-Agnostic Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI agent now understands image (vision), audio (transcription) and PDF (text) that the lead sends — working with Claude, OpenAI and Gemini, and universal for any future model.

**Architecture:** Two layers. (1) **Universal**: a derivation worker generates `media_derived_text` (transcript/OCR/vision) per media — plain text that ANY model reads, injected into the agent context in place of `[image]`/`[audio]`. (2) **Improvement**: for the media of the current shift, if the model is capable (capability registry), the native content part of the AI SDK v7 (`{type:'image'}`/`{type:'file'}`) is attached — the seam `run-model-call.ts` already passes `ModelMessage[]` raw and the AI SDK normalizes it per provider. Unknown model → only derived, never breaks.

**Tech Stack:** AI SDK v7 (`ai@7.0.31`, `@ai-sdk/{anthropic,openai,google}` already installed), Supabase Storage (`whatsapp-media`), `pdf-parse`/`pdfjs-dist` (via RAG's `extractPdfText`), event_log + workers, Vitest. **This stack is as of 2026-07-22:** `pdf-parse` was removed from `package.json` in issue #238 — today `extractPdfText` only runs `pdfjs-dist`.

## Global Constraints

- Master Spec (Wave 3): `docs/superpowers/specs/2026-07-21-inbox-multimodal-design.md`. Handoff `HANDOFF-inbox-multimodal.md` (MANDATORY visible proof protocol).
- **Model-agnostic is requirement #1**: the textual derivative (universal layer) MUST work with any model; the native part is gated by capability and is never the only source.
- Provider and model are **separate fields** at runtime (`config.provider` = `"anthropic"`/`"openai"`/`"google"`; `modelId` = pure id). DO NOT use slug `"provider/model"`.
- BYOK: key resolved per turn via `resolveOrgLlmConfig` (`lib/agent-engine/edge/llm/credentials.ts`) from table `ai_provider_credentials` (check accepts anthropic/openai/google). Plaintext only in memory, never logged in.
- Egress from the worker goes through the allowlist (`allowlistedFetch`/`buildAllowlist` of `../egress`) — every new provider declares its canonical endpoint.
- Trigger Postgres NEVER does HTTP; derivation is worker consuming `event_log`.
- Admin client (service role) filters `organization_id` manually in every query.
- Migration: versioned file + idempotent appendix in `supabase/baseline.sql` + line in `MANIFEST.md`. Next number: **0056** (last is 0055).
- Zod in external input; without `console.log` (use `logger`/`console.error` in the file's local pattern); typecheck/lint/green tests by task (never validate via `cmd | tail`).
- **Video is OUT of this wave** (Wave 3.1): requires ffmpeg in the worker image, flag off by default. Columns/flag are provisioned here (T1), but video derivation is NOT implemented.
- Final proof: agent responding to real image/audio/PDF in a real conversation, tested on **≥2 providers** (Claude + OpenAI or Gemini) changing the agent's config.

## File Structure

| Archive | Responsibility |
|---|---|
| `lib/agent-engine/edge/llm/capabilities.ts` (new) | Capability registry: `modelCapabilities(provider, modelId)` → `{image, pdf}`. Model-agnostic metadata, conservative default. |
| `lib/agent-engine/edge/llm/providers.ts` (mod) | +factories `openai`, `google` (endpoints + fetch contido). |
| `lib/messaging/media/transcription.ts` (new) | `TranscriptionProvider` pluggable; default API (OpenAI Whisper via BYOK). |
| `lib/messaging/media/derive.ts` (new) | `deriveMediaText({kind, buffer, mime, ...})` — dispatch vision/transcript/pdf. Pure (injected deps). |
| `workers/media-derive-worker.ts` + `.handler.ts` (new) | Consumes `media.derive_requested`; fills `media_derived_text`/`media_derived_status`. |
| `workers/media-persist-worker.ts` (mod) | Emits `media.derive_requested` after successful persistence. |
| `lib/event-log/register-handlers.ts` (mod) | Registers `mediaDeriveHandler`. |
| `lib/agent-engine/edge/crm/get-lead-context.ts` (mod) | Carrega `media_storage_path/media_mime/type/media_derived_text`; usa derivado no lugar de `[tipo]`. |
| `lib/agent-engine/agent/agent-config.ts` (mod) | Reads flag `multimodal_input` of the published version. |
| `lib/agent-engine/agent/media-parts.ts` (new) | `buildNativeMediaParts(...)` — fetches binary from Storage + mounts native content parts (capability-gated). |
| `lib/agent-engine/agent/inbound-turn.ts` (mod) | Injeta as parts no `openingMessages`; pruna no checkpoint. |
| `supabase/migrations/..._0056_...` + baseline + MANIFEST | Colunas `media_derived_text`, `media_derived_status`, flags `multimodal_input`/`video_frames_enabled`. |

---

### Task 1: Migration 0056 — derivative columns + per-agent multimodal flags

**Files:**
- Create: `supabase/migrations/20260722120000_0056_media_multimodal.sql`
- Modify: `supabase/baseline.sql` (appendix), `supabase/migrations/MANIFEST.md`, `lib/database.types.ts` (2 tables)

**Interfaces:**
- Produces: `messages.media_derived_text text`, `messages.media_derived_status text` (null|'pending'|'ready'|'failed'); `ai_agent_versions.multimodal_input boolean not null default true`, `ai_agent_versions.video_frames_enabled boolean not null default false`.

- [ ] **Step 1: Create the migration**

```sql
-- 0056: derivado textual de mídia (Onda 3 multimodal) + flags por-agente.
-- media_derived_text: transcrição/OCR/visão — camada universal que qualquer
-- modelo lê. multimodal_input: liga a parte nativa (capability-gated) por agente.
alter table messages
  add column if not exists media_derived_text text,
  add column if not exists media_derived_status text;

alter table ai_agent_versions
  add column if not exists multimodal_input boolean not null default true,
  add column if not exists video_frames_enabled boolean not null default false;
```

- [ ] **Step 2: Idempotent appendix in `supabase/baseline.sql`** (at the end, pattern of existing blocks)

```sql
-- ---- media multimodal: derivado + flags (migration 0056) ----
alter table messages
  add column if not exists media_derived_text text,
  add column if not exists media_derived_status text;
alter table ai_agent_versions
  add column if not exists multimodal_input boolean not null default true,
  add column if not exists video_frames_enabled boolean not null default false;
```

- [ ] **Step 3: Line in MANIFEST**

```markdown
| 0056 | 20260722120000_0056_media_multimodal | Colunas `media_derived_text`/`media_derived_status` em messages + flags `multimodal_input`/`video_frames_enabled` em ai_agent_versions (Onda 3 agente multimodal). |
```

- [ ] **Step 4: Aplicar e provar** — via `mcp__plugin_supabase_supabase__apply_migration` ou `supabase db query --linked`. SQL de prova:

```sql
select column_name from information_schema.columns
where table_name='messages' and column_name in ('media_derived_text','media_derived_status')
union all
select column_name from information_schema.columns
where table_name='ai_agent_versions' and column_name in ('multimodal_input','video_frames_enabled')
order by column_name;
```

Expected: 4 linhas.

- [ ] **Step 5: Reflect on `lib/database.types.ts`** — in the Row/Insert/Update of `messages` add `media_derived_text: string | null` and `media_derived_status: string | null`; to `ai_agent_versions` add `multimodal_input: boolean` and `video_frames_enabled: boolean`. (If `supabase gen types` is available, regenerate; otherwise manual editing of the 3 variants per table.)

- [ ] **Step 6: Typecheck + commit**

```bash
npm run typecheck
git add supabase/migrations/20260722120000_0056_media_multimodal.sql supabase/baseline.sql supabase/migrations/MANIFEST.md lib/database.types.ts
git commit -m "feat(multimodal): migration 0056 — derivado de mídia + flags multimodais por-agente"
```

---

### Task 2: Capability registry (model-agnostic metadata)

**Files:**
- Create: `lib/agent-engine/edge/llm/capabilities.ts`
- Test: `tests/unit/agent-llm-capabilities.test.ts`

**Interfaces:**
- Produces: `interface ModelCapabilities { image: boolean; pdf: boolean }` and `modelCapabilities(provider: string, modelId: string): ModelCapabilities`. Conservative default `{image:false, pdf:false}` for an unknown provider — ensures a new model works through derived content without native content parts.

- [ ] **Step 1: Write the test that fails**

```ts
// tests/unit/agent-llm-capabilities.test.ts
import { describe, expect, it } from "vitest";

import { modelCapabilities } from "@/lib/agent-engine/edge/llm/capabilities";

describe("modelCapabilities", () => {
  it("providers conhecidos aceitam imagem e pdf nativos", () => {
    expect(modelCapabilities("anthropic", "claude-sonnet-4-6")).toEqual({ image: true, pdf: true });
    expect(modelCapabilities("openai", "gpt-5")).toEqual({ image: true, pdf: true });
    expect(modelCapabilities("google", "gemini-2.5-pro")).toEqual({ image: true, pdf: true });
  });
  it("provider DESCONHECIDO cai no default conservador (só derivado)", () => {
    expect(modelCapabilities("novissima-ia", "modelo-x")).toEqual({ image: false, pdf: false });
  });
  it("modelo explicitamente text-only rebaixa mesmo em provider conhecido", () => {
    // um modelo de embeddings/text-only não deve receber imagem nativa
    expect(modelCapabilities("openai", "text-embedding-3-large")).toEqual({ image: false, pdf: false });
  });
});
```

- [ ] **Step 2: Rodar e ver falhar** — `npx vitest run tests/unit/agent-llm-capabilities.test.ts` → FAIL.

- [ ] **Step 3: Implementar**

```ts
// lib/agent-engine/edge/llm/capabilities.ts
/**
 * Capability registry model-agnóstico (Onda 3). Decide se a mídia do turno vai
 * como PARTE NATIVA (image/file) além do derivado textual. É metadata, não um
 * gate de correção: o derivado universal sempre existe, então um modelo
 * desconhecido (default {false,false}) ainda "vê" a mídia via texto.
 *
 * Estender = uma linha (novo provider ou override de modelo). Conservador por
 * construção: só afirma nativo para o que sabemos que funciona.
 */
export interface ModelCapabilities {
  image: boolean;
  pdf: boolean;
}

const NATIVE: ModelCapabilities = { image: true, pdf: true };
const NONE: ModelCapabilities = { image: false, pdf: false };

// Famílias flagship dos 3 providers aceitam imagem+pdf via content parts da AI SDK.
const PROVIDER_DEFAULT: Record<string, ModelCapabilities> = {
  anthropic: NATIVE,
  openai: NATIVE,
  google: NATIVE,
};

// Substrings de modelos que NÃO são de chat multimodal (embeddings, TTS, etc.)
// — rebaixam mesmo num provider capaz. Deny-list explícita e pequena.
const TEXT_ONLY_HINTS = ["embedding", "tts", "whisper", "moderation"];

export function modelCapabilities(provider: string, modelId: string): ModelCapabilities {
  const id = (modelId ?? "").toLowerCase();
  if (TEXT_ONLY_HINTS.some((h) => id.includes(h))) return { ...NONE };
  const base = PROVIDER_DEFAULT[provider?.toLowerCase()] ?? NONE;
  return { ...base };
}
```

- [ ] **Step 4: Run and see pass** — PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/agent-engine/edge/llm/capabilities.ts tests/unit/agent-llm-capabilities.test.ts
git commit -m "feat(multimodal): capability registry model-agnóstico (default conservador)"
```

---

### Task 3: Registrar providers OpenAI e Google

**Files:**
- Modify: `lib/agent-engine/edge/llm/providers.ts`
- Test: `tests/unit/agent-providers-registry.test.ts`

**Interfaces:**
- Consumes: `createDefaultRegistry` existente.
- Produces: registry with keys `anthropic`, `openai`, `google` (each factory `(apiKey, modelId) => LanguageModel`).

- [ ] **Step 1: Write the test that fails**

```ts
// tests/unit/agent-providers-registry.test.ts
import { describe, expect, it } from "vitest";

import { createDefaultRegistry } from "@/lib/agent-engine/edge/llm/providers";

describe("createDefaultRegistry", () => {
  it("registra os três providers do lançamento multimodal", () => {
    const reg = createDefaultRegistry();
    expect(Object.keys(reg).sort()).toEqual(["anthropic", "google", "openai"]);
  });
  it("cada factory produz um LanguageModel (não lança ao instanciar)", () => {
    const reg = createDefaultRegistry();
    expect(() => reg.anthropic("k", "claude-sonnet-4-6")).not.toThrow();
    expect(() => reg.openai("k", "gpt-5")).not.toThrow();
    expect(() => reg.google("k", "gemini-2.5-pro")).not.toThrow();
  });
});
```

- [ ] **Step 2: Run and see fail** — FAIL (only `anthropic` registered).

- [ ] **Step 3: Implementar** — em `lib/agent-engine/edge/llm/providers.ts`:

Swap the top imports:

```ts
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
```

Add the endpoint constants next to `ANTHROPIC_ENDPOINT`:

```ts
const OPENAI_ENDPOINT = 'https://api.openai.com';
const GOOGLE_ENDPOINT = 'https://generativelanguage.googleapis.com';
```

Replace the body of `createDefaultRegistry` to contain the 3, each with its contained fetch:

```ts
export function createDefaultRegistry(opts?: { allowedHosts?: string[] }): ProviderRegistry {
  const extra = opts?.allowedHosts ?? [];
  const contain = (endpoint: string): typeof fetch => {
    const allow = buildAllowlist([endpoint, ...extra]);
    return (input, init) => {
      const url = typeof input === 'string' || input instanceof URL ? input : input.url;
      return allowlistedFetch(url, init, { allowlist: allow });
    };
  };
  return {
    anthropic: (apiKey, modelId) =>
      createAnthropic({ apiKey, fetch: contain(ANTHROPIC_ENDPOINT) })(modelId),
    openai: (apiKey, modelId) =>
      createOpenAI({ apiKey, fetch: contain(OPENAI_ENDPOINT) })(modelId),
    google: (apiKey, modelId) =>
      createGoogleGenerativeAI({ apiKey, fetch: contain(GOOGLE_ENDPOINT) })(modelId),
  };
}
```

- [ ] **Step 4: Rodar e ver passar** — `npx vitest run tests/unit/agent-providers-registry.test.ts` → PASS.

- [ ] **Step 5: Typecheck + agent suite + commit**

```bash
npm run typecheck
npx vitest run tests/unit/agent-providers-registry.test.ts
git add lib/agent-engine/edge/llm/providers.ts tests/unit/agent-providers-registry.test.ts
git commit -m "feat(multimodal): registra providers OpenAI e Google (multi-modelo)"
```

---

### Task 4: TranscriptionProvider pluggable (default API)

**Files:**
- Create: `lib/messaging/media/transcription.ts`
- Test: `tests/unit/media-transcription.test.ts`

**Interfaces:**
- Produces:
  - `interface TranscriptionProvider { transcribe(audio: Buffer, mime: string): Promise<string> }`
  - `interface TranscriptionCreds { apiKey: string; model?: string; baseUrl?: string }`
  - `apiTranscriptionProvider(creds: TranscriptionCreds, fetchImpl?: typeof fetch): TranscriptionProvider` — POSTa multipart pro OpenAI-compatible endpoint `/v1/audio/transcriptions` (Whisper); default model `whisper-1`.

- [ ] **Step 1: Write the test that fails**

```ts
// tests/unit/media-transcription.test.ts
import { describe, expect, it, vi } from "vitest";

import { apiTranscriptionProvider } from "@/lib/messaging/media/transcription";

describe("apiTranscriptionProvider", () => {
  it("POSTa multipart pro endpoint de transcrição e devolve o texto", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ text: "olá, quero comprar" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const provider = apiTranscriptionProvider({ apiKey: "sk-test" }, fetchMock);
    const text = await provider.transcribe(Buffer.from([1, 2, 3]), "audio/ogg; codecs=opus");
    expect(text).toBe("olá, quero comprar");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain("/v1/audio/transcriptions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
    expect(init.body).toBeInstanceOf(FormData);
  });

  it("propaga erro HTTP do provider", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("nope", { status: 401 }));
    const provider = apiTranscriptionProvider({ apiKey: "bad" }, fetchMock);
    await expect(provider.transcribe(Buffer.from([1]), "audio/ogg")).rejects.toThrow(/transcription_401/);
  });
});
```

- [ ] **Step 2: Run and watch fail** — FAIL.

- [ ] **Step 3: Implementar**

```ts
// lib/messaging/media/transcription.ts
/**
 * Transcrição de áudio plugável (Onda 3). Default: API speech-to-text
 * OpenAI-compatível (Whisper) via BYOK. O derivado é texto → alimenta QUALQUER
 * modelo de chat (camada universal). Um backend mlx-whisper local implementa a
 * mesma interface para self-host em Apple Silicon (fora deste MVP).
 */
export interface TranscriptionProvider {
  transcribe(audio: Buffer, mime: string): Promise<string>;
}

export interface TranscriptionCreds {
  apiKey: string;
  model?: string;
  baseUrl?: string;
}

const DEFAULT_BASE = "https://api.openai.com";
const DEFAULT_MODEL = "whisper-1";

function extFor(mime: string): string {
  const base = mime.split(";")[0]!.trim().toLowerCase();
  if (base.includes("ogg")) return "ogg";
  if (base.includes("mpeg") || base.includes("mp3")) return "mp3";
  if (base.includes("mp4") || base.includes("m4a")) return "m4a";
  if (base.includes("webm")) return "webm";
  if (base.includes("wav")) return "wav";
  return "bin";
}

export function apiTranscriptionProvider(
  creds: TranscriptionCreds,
  fetchImpl: typeof fetch = fetch,
): TranscriptionProvider {
  const base = creds.baseUrl ?? DEFAULT_BASE;
  const model = creds.model ?? DEFAULT_MODEL;
  return {
    async transcribe(audio, mime) {
      const form = new FormData();
      form.append("model", model);
      form.append(
        "file",
        new Blob([new Uint8Array(audio)], { type: mime.split(";")[0]!.trim() }),
        `audio.${extFor(mime)}`,
      );
      const res = await fetchImpl(`${base}/v1/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${creds.apiKey}` },
        body: form,
      });
      if (!res.ok) throw new Error(`transcription_${res.status}`);
      const json = (await res.json()) as { text?: string };
      return json.text ?? "";
    },
  };
}
```

- [ ] **Step 4: Run and see pass** — PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/messaging/media/transcription.ts tests/unit/media-transcription.test.ts
git commit -m "feat(multimodal): TranscriptionProvider plugável (API Whisper default, BYOK)"
```

---

### Task 5: `deriveMediaText` — pure branch dispatch

**Files:**
- Create: `lib/messaging/media/derive.ts`
- Test: `tests/unit/media-derive.test.ts`

**Interfaces:**
- Consumes: `TranscriptionProvider` (T4); `extractPdfText` de `@/lib/ai/rag/extractors/pdf`.
- Produces:
  - `type DerivableKind = "image" | "audio" | "document"`
  - `interface DeriveDeps { transcriber: TranscriptionProvider; describeImage(buffer: Buffer, mime: string): Promise<string>; extractPdf(buffer: Buffer): Promise<string> }`
  - `deriveMediaText(kind: string, buffer: Buffer, mime: string, deps: DeriveDeps): Promise<string>` — audio→transcribe, document(pdf)→extractPdf, image→describeImage; outros → `""`. Trunca a 8000 chars.

- [ ] **Step 1: Write the test that fails**

```ts
// tests/unit/media-derive.test.ts
import { describe, expect, it, vi } from "vitest";

import { deriveMediaText, type DeriveDeps } from "@/lib/messaging/media/derive";

function deps(over: Partial<DeriveDeps> = {}): DeriveDeps {
  return {
    transcriber: { transcribe: vi.fn(async () => "transcrição do áudio") },
    describeImage: vi.fn(async () => "uma foto de um tênis vermelho"),
    extractPdf: vi.fn(async () => "conteúdo do pdf"),
    ...over,
  };
}

describe("deriveMediaText", () => {
  it("audio → transcrição", async () => {
    expect(await deriveMediaText("audio", Buffer.from([1]), "audio/ogg", deps())).toBe(
      "transcrição do áudio",
    );
  });
  it("document pdf → texto extraído", async () => {
    expect(
      await deriveMediaText("document", Buffer.from([1]), "application/pdf", deps()),
    ).toBe("conteúdo do pdf");
  });
  it("image → descrição por visão", async () => {
    expect(await deriveMediaText("image", Buffer.from([1]), "image/jpeg", deps())).toBe(
      "uma foto de um tênis vermelho",
    );
  });
  it("document NÃO-pdf → vazio (sem extrator)", async () => {
    expect(await deriveMediaText("document", Buffer.from([1]), "text/csv", deps())).toBe("");
  });
  it("tipo sem derivação (sticker/video) → vazio", async () => {
    expect(await deriveMediaText("sticker", Buffer.from([1]), "image/webp", deps())).toBe("");
    expect(await deriveMediaText("video", Buffer.from([1]), "video/mp4", deps())).toBe("");
  });
  it("trunca derivado gigante a 8000 chars", async () => {
    const huge = "a".repeat(20000);
    const out = await deriveMediaText("document", Buffer.from([1]), "application/pdf", deps({
      extractPdf: vi.fn(async () => huge),
    }));
    expect(out.length).toBe(8000);
  });
});
```

- [ ] **Step 2: Run and watch fail** — FAIL.

- [ ] **Step 3: Implementar**

```ts
// lib/messaging/media/derive.ts
/**
 * Derivação textual de mídia (Onda 3, camada UNIVERSAL). Puro: as capacidades
 * (transcrição, visão, extração de pdf) são injetadas — o worker as monta com as
 * credenciais BYOK da org. O resultado é texto que qualquer modelo de chat lê.
 */
import type { TranscriptionProvider } from "@/lib/messaging/media/transcription";

const MAX_DERIVED_CHARS = 8000;

export interface DeriveDeps {
  transcriber: TranscriptionProvider;
  describeImage(buffer: Buffer, mime: string): Promise<string>;
  extractPdf(buffer: Buffer): Promise<string>;
}

export async function deriveMediaText(
  kind: string,
  buffer: Buffer,
  mime: string,
  deps: DeriveDeps,
): Promise<string> {
  const base = mime.split(";")[0]!.trim().toLowerCase();
  let text = "";
  if (kind === "audio") {
    text = await deps.transcriber.transcribe(buffer, mime);
  } else if (kind === "document" && base === "application/pdf") {
    text = await deps.extractPdf(buffer);
  } else if (kind === "image") {
    text = await deps.describeImage(buffer, mime);
  }
  // sticker/video/document-não-pdf: sem derivado nesta onda.
  return (text ?? "").slice(0, MAX_DERIVED_CHARS);
}
```

- [ ] **Step 4: Run and see pass** — PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add lib/messaging/media/derive.ts tests/unit/media-derive.test.ts
git commit -m "feat(multimodal): deriveMediaText — despacho puro (áudio/pdf/imagem)"
```

---

### Task 6: Derivation Worker — fills in `media_derived_text`

**Files:**
- Create: `workers/media-derive-worker.ts`, `workers/media-derive-worker.handler.ts`
- Modify: `workers/media-persist-worker.ts` (emit `media.derive_requested` on success), `lib/event-log/register-handlers.ts`
- Test: `tests/unit/media-derive-worker.test.ts`

**Interfaces:**
- Consumes: `deriveMediaText`/`DeriveDeps` (T5), `apiTranscriptionProvider` (T4), `resolveOrgLlmConfig` (`lib/agent-engine/edge/llm/credentials.ts` → `OrgLlmConfig{provider,apiKey,defaultModel}`), `createDefaultRegistry` (T3), `modelCapabilities` (T2), `extractPdfText` de `@/lib/ai/rag/extractors/pdf`, `generateText` de `ai`, `EventHandler`/`EventRow`/`HandlerResult` de `@/lib/event-log/dispatcher`, `createAdminClient`.
- Produces: `deriveMessageMedia(row: EventRow): Promise<HandlerResult>` and `mediaDeriveHandler: EventHandler` (key `"media_derive_v1"`, events `["media.derive_requested"]`). Effect: `messages.media_derived_text` + `media_derived_status` ('ready'|'failed'). Idempotent (skips if already 'ready').

- [ ] **Step 1: Write the test that fails** (mocka storage + deriveMediaText — tests orchestration/idempotence/state, not external APIs)

```ts
// tests/unit/media-derive-worker.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const downloadMock = vi.fn();
const updateEqMock = vi.fn();
const messageRow = {
  id: "msg1",
  organization_id: "org1",
  type: "audio" as string,
  media_mime: "audio/ogg",
  media_storage_path: "org1/conv1/msg1.ogg",
  media_derived_status: null as string | null,
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: messageRow, error: null }) }) }) }),
      update: (patch: Record<string, unknown>) => {
        updateEqMock(patch);
        return { eq: () => ({ eq: async () => ({ error: null }) }) };
      },
    }),
    storage: { from: () => ({ download: downloadMock }) },
  }),
}));

vi.mock("@/lib/messaging/media/derive", () => ({
  deriveMediaText: vi.fn(async () => "transcrição do áudio real"),
}));

// resolveOrgLlmConfig e generateText mockados: o worker precisa de credencial p/
// montar as deps, mas o teste não exercita rede.
vi.mock("@/lib/agent-engine/edge/llm/credentials", () => ({
  resolveOrgLlmConfig: vi.fn(async () => ({
    provider: "openai",
    apiKey: "sk-test",
    defaultModel: "gpt-5",
    params: {},
    enabledModels: [],
    monthlyBudgetCents: null,
  })),
}));

import { deriveMessageMedia } from "@/workers/media-derive-worker";
import { deriveMediaText } from "@/lib/messaging/media/derive";

function eventRow(attempts = 0) {
  return {
    id: "ev1",
    organization_id: "org1",
    event_type: "media.derive_requested",
    entity_kind: "message",
    entity_id: "msg1",
    payload: { message_id: "msg1" },
    metadata: {},
    consumed_by: [],
    attempts,
  };
}

describe("deriveMessageMedia", () => {
  beforeEach(() => {
    downloadMock.mockReset().mockResolvedValue({ data: new Blob([new Uint8Array([1, 2, 3])]), error: null });
    updateEqMock.mockReset();
    messageRow.media_derived_status = null;
    messageRow.type = "audio";
    vi.mocked(deriveMediaText).mockResolvedValue("transcrição do áudio real");
  });

  it("baixa a mídia, deriva e grava ready", async () => {
    const r = await deriveMessageMedia(eventRow());
    expect(r.status).toBe("ok");
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({ media_derived_text: "transcrição do áudio real", media_derived_status: "ready" }),
    );
  });

  it("pula se já derivado (idempotência)", async () => {
    messageRow.media_derived_status = "ready";
    const r = await deriveMessageMedia(eventRow());
    expect(r.status).toBe("skipped");
    expect(deriveMediaText).not.toHaveBeenCalled();
  });

  it("tipo sem derivado (sticker) → skipped sem baixar", async () => {
    messageRow.type = "sticker";
    const r = await deriveMessageMedia(eventRow());
    expect(r.status).toBe("skipped");
    expect(downloadMock).not.toHaveBeenCalled();
  });

  it("erro na derivação marca failed no último attempt", async () => {
    vi.mocked(deriveMediaText).mockRejectedValue(new Error("transcription_503"));
    const r = await deriveMessageMedia(eventRow(4));
    expect(r.status).toBe("error");
    expect(updateEqMock).toHaveBeenCalledWith(
      expect.objectContaining({ media_derived_status: "failed" }),
    );
  });
});
```

- [ ] **Step 2: Run and watch fail** — FAIL.

- [ ] **Step 3: Implementar o worker**

```ts
// workers/media-derive-worker.ts
/**
 * Consome `media.derive_requested`: baixa a mídia persistida (Onda 0), gera o
 * derivado textual model-agnóstico (transcrição/visão/pdf) e grava em
 * messages.media_derived_text. Camada UNIVERSAL da Onda 3 — o texto alimenta
 * qualquer modelo de chat. Retry/backoff delegados ao drain (padrão do repo).
 */
import { generateText } from "ai";

import { extractPdfText } from "@/lib/ai/rag/extractors/pdf";
import { modelCapabilities } from "@/lib/agent-engine/edge/llm/capabilities";
import { resolveOrgLlmConfig } from "@/lib/agent-engine/edge/llm/credentials";
import { createDefaultRegistry } from "@/lib/agent-engine/edge/llm/providers";
import type { EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { deriveMediaText, type DeriveDeps } from "@/lib/messaging/media/derive";
import { apiTranscriptionProvider } from "@/lib/messaging/media/transcription";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAgentPool } from "@/workers/agent-worker/pool"; // pool pg do worker (ver nota)

export const MEDIA_DERIVE_CONSUMER_KEY = "media_derive_v1";
const DRAIN_MAX_ATTEMPTS = 5; // espelho de lib/event-log/drain.ts

const DERIVABLE = new Set(["audio", "image", "document"]);

interface MessageRow {
  id: string;
  organization_id: string;
  type: string;
  media_mime: string | null;
  media_storage_path: string | null;
  media_derived_status: string | null;
}

export async function deriveMessageMedia(row: EventRow): Promise<HandlerResult> {
  const consumer_key = MEDIA_DERIVE_CONSUMER_KEY;
  const messageId = (row.payload.message_id as string | undefined) ?? row.entity_id;
  if (!messageId) return { consumer_key, status: "skipped", detail: "no message_id" };

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("messages")
    .select("id, organization_id, type, media_mime, media_storage_path, media_derived_status")
    .eq("id", messageId)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (error) return { consumer_key, status: "error", detail: error.message };

  const msg = data as MessageRow | null;
  if (!msg?.media_storage_path) return { consumer_key, status: "skipped", detail: "no media" };
  if (msg.media_derived_status === "ready") return { consumer_key, status: "skipped", detail: "already derived" };
  if (!DERIVABLE.has(msg.type)) return { consumer_key, status: "skipped", detail: `type ${msg.type}` };

  const markFailed = async () => {
    await admin.from("messages").update({ media_derived_status: "failed" })
      .eq("id", msg.id).eq("organization_id", msg.organization_id);
  };

  try {
    const dl = await admin.storage.from("whatsapp-media").download(msg.media_storage_path);
    if (dl.error || !dl.data) throw new Error(`storage_download_failed: ${dl.error?.message ?? "no_data"}`);
    const buffer = Buffer.from(await dl.data.arrayBuffer());

    // Credencial BYOK da org p/ visão (imagem). Transcrição usa a mesma chave se
    // o provider for openai; senão exige credencial openai dedicada (Whisper).
    const llm = await resolveOrgLlmConfig(getAgentPool(), row.organization_id);
    const deps = buildDeriveDeps(llm);

    const text = await deriveMediaText(msg.type, buffer, msg.media_mime ?? "application/octet-stream", deps);
    await admin.from("messages")
      .update({ media_derived_text: text, media_derived_status: "ready" })
      .eq("id", msg.id).eq("organization_id", msg.organization_id);
    return { consumer_key, status: "ok" };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    if (row.attempts >= DRAIN_MAX_ATTEMPTS - 1) {
      logger.error("[media-derive] failed permanently", { message_id: msg.id, detail });
      await markFailed();
    }
    return { consumer_key, status: "error", detail };
  }
}

function buildDeriveDeps(llm: { provider: string; apiKey: string; defaultModel: string | null }): DeriveDeps {
  const registry = createDefaultRegistry();
  const visionCapable = modelCapabilities(llm.provider, llm.defaultModel ?? "").image;
  const describeImage: DeriveDeps["describeImage"] = async (buffer, mime) => {
    if (!visionCapable) return ""; // provider sem visão → sem descrição (áudio/pdf ainda funcionam)
    const factory = registry[llm.provider];
    if (!factory) return "";
    const res = await generateText({
      model: factory(llm.apiKey, llm.defaultModel ?? ""),
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Descreva objetivamente esta imagem em 1-2 frases, em português, para um atendente de vendas entender o que o cliente enviou." },
            { type: "image", image: buffer, mediaType: mime.split(";")[0] },
          ],
        },
      ],
    });
    return res.text;
  };
  return {
    transcriber: apiTranscriptionProvider({ apiKey: llm.apiKey }),
    describeImage,
    extractPdf: extractPdfText,
  };
}
```

> **Implementation note:** the worker needs a `pg.Pool` for `resolveOrgLlmConfig`. Check how `workers/agent-worker/main.ts` gets its pool (e.g. an exported singleton). If there is no `@/workers/agent-worker/pool`, reuse the same pooling mechanism that the agent-worker uses (import where it creates the `pg.Pool` from), or create a thin `getAgentPool()` helper there. Adjust import in the first typecheck error line — DO NOT invent a module; follow the existing daemon pattern.

- [ ] **Step 4: Implementar o handler + registrar**

```ts
// workers/media-derive-worker.handler.ts
import type { EventHandler } from "@/lib/event-log/dispatcher";
import { MEDIA_DERIVE_CONSUMER_KEY, deriveMessageMedia } from "@/workers/media-derive-worker";

export const mediaDeriveHandler: EventHandler = {
  key: MEDIA_DERIVE_CONSUMER_KEY,
  events: ["media.derive_requested"],
  handle: deriveMessageMedia,
};
```

In `lib/event-log/register-handlers.ts`, add the import + `registerHandler(mediaDeriveHandler);` (alongside the existing handlers, without reordering).

- [ ] **Step 5: Emit `media.derive_requested` in the persist worker** — at `workers/media-persist-worker.ts`, at the point where it marks `media_status='stored'` successfully (after upload+update ok, before `return { ...status:"ok" }`), emit the derivation event:

```ts
    await admin.rpc("emit_event" as never, {
      p_event_type: "media.derive_requested",
      p_entity_kind: "message",
      p_entity_id: msg.id,
      p_payload: { message_id: msg.id },
      p_metadata: { source: "media_persist" },
      p_organization_id: msg.organization_id,
    } as never);
```

(fire-and-forget on file pattern; failed emit does not reverse persistence.)

- [ ] **Step 6: Run all + commit**

```bash
npm run typecheck
npx vitest run tests/unit/media-derive-worker.test.ts
git add workers/media-derive-worker.ts workers/media-derive-worker.handler.ts workers/media-persist-worker.ts lib/event-log/register-handlers.ts tests/unit/media-derive-worker.test.ts
git commit -m "feat(multimodal): worker media_derive_v1 — preenche media_derived_text (BYOK, model-agnóstico)"
```

---

### Task 7: Agent context loads media + uses derivative

**Files:**
- Modify: `lib/agent-engine/edge/crm/get-lead-context.ts` (HistoryRow, SELECT, LeadContextMessage, flattening), `lib/agent-engine/agent/agent-config.ts` (flag `multimodalInput`)
- Test: `tests/unit/get-lead-context-media.test.ts`

**Interfaces:**
- Consumes: nothing new besides the schema.
- Produces:
  - `LeadContextMessage` ganha campos opcionais: `type?: string; media_storage_path?: string | null; media_mime?: string | null`.
  - Flattening: `body` uses `media_derived_text` when present; else `[tipo]`.
  - `PublishedAgentConfig.multimodalInput: boolean` (lido de `v.multimodal_input`).

- [ ] **Step 1: Write the test that fails**

```ts
// tests/unit/get-lead-context-media.test.ts
import { describe, expect, it } from "vitest";

import { __test_fitToBudget } from "@/lib/agent-engine/edge/crm/get-lead-context";

// fitToBudget é interno; exportar como __test_fitToBudget (ver Step 3).
describe("fitToBudget — mídia no contexto", () => {
  const base = { lead_id: "l1", contact: { name: "x", phone: null, email: null, tags: [], is_blocked: false }, conversation_id: "c1" };

  it("mídia com derivado usa o TEXTO derivado (não [tipo])", () => {
    const ctx = __test_fitToBudget(base, [
      { direction: "inbound", type: "audio", body: null, media_url: "u", media_storage_path: "p", media_mime: "audio/ogg", media_derived_text: "quero o tênis 42", sent_at: "2026-07-22T10:00:00Z" },
    ], 100000);
    expect(ctx.messages[0]!.body).toBe("quero o tênis 42");
    expect(ctx.messages[0]!.type).toBe("audio");
    expect(ctx.messages[0]!.media_storage_path).toBe("p");
  });

  it("mídia SEM derivado ainda cai no marcador [tipo]", () => {
    const ctx = __test_fitToBudget(base, [
      { direction: "inbound", type: "image", body: null, media_url: "u", media_storage_path: "p", media_mime: "image/jpeg", media_derived_text: null, sent_at: "2026-07-22T10:00:00Z" },
    ], 100000);
    expect(ctx.messages[0]!.body).toBe("[image]");
  });

  it("texto puro inalterado", () => {
    const ctx = __test_fitToBudget(base, [
      { direction: "inbound", type: "text", body: "oi", media_url: null, media_storage_path: null, media_mime: null, media_derived_text: null, sent_at: "2026-07-22T10:00:00Z" },
    ], 100000);
    expect(ctx.messages[0]!.body).toBe("oi");
  });
});
```

- [ ] **Step 2: Run and see fail** — FAIL (fields and `__test_fitToBudget` do not exist).

- [ ] **Step 3: Implementar** — em `lib/agent-engine/edge/crm/get-lead-context.ts`:

Estender `HistoryRow` (L86-92):

```ts
interface HistoryRow {
  direction: 'inbound' | 'outbound';
  type: string;
  body: string | null;
  media_url: string | null;
  media_storage_path: string | null;
  media_mime: string | null;
  media_derived_text: string | null;
  sent_at: string;
}
```

Expand history SELECT (L128-135):

```ts
          `select direction, type, body, media_url, media_storage_path, media_mime,
                  media_derived_text, sent_at::text as sent_at
           from messages
           where organization_id = $1 and conversation_id = $2
             and direction in ('inbound', 'outbound')
           order by sent_at desc, id desc
           limit $3`,
```

Estender `LeadContextMessage` (L37-42):

```ts
export interface LeadContextMessage {
  direction: 'inbound' | 'outbound';
  /** Corpo textual; mídia usa o derivado (transcrição/visão/pdf) ou marcador [tipo]. */
  body: string;
  sent_at: string;
  /** Metadados de mídia (Onda 3): presentes só em mensagens com mídia. */
  type?: string;
  media_storage_path?: string | null;
  media_mime?: string | null;
}
```

Trocar o flattening em `fitToBudget` (L181-186):

```ts
  let messages: LeadContextMessage[] = history.map((m) => ({
    direction: m.direction,
    // Onda 3: mídia usa o derivado textual (universal); sem derivado, marcador [tipo].
    body: m.body ?? (m.media_derived_text ?? (m.media_storage_path || m.media_url ? `[${m.type}]` : '')),
    sent_at: m.sent_at,
    ...(m.media_storage_path || m.media_url
      ? { type: m.type, media_storage_path: m.media_storage_path, media_mime: m.media_mime }
      : {}),
  }));
```

Export `fitToBudget` for testing (next to the definition):

```ts
/** @internal exposto p/ teste — não usar fora de testes. */
export const __test_fitToBudget = fitToBudget;
```

- [ ] **Step 4: Add the flag at `agent-config.ts`** — at `PublishedAgentConfig` (after `handoffToolEnabled`): `multimodalInput: boolean;`; at `Row`: `multimodal_input: boolean;`; in SELECT (after `v.handoff_tool_enabled,`): `v.multimodal_input,`; no return: `multimodalInput: r.multimodal_input,`.

- [ ] **Step 5: Run everything + commit**

```bash
npm run typecheck
npx vitest run tests/unit/get-lead-context-media.test.ts
git add lib/agent-engine/edge/crm/get-lead-context.ts lib/agent-engine/agent/agent-config.ts tests/unit/get-lead-context-media.test.ts
git commit -m "feat(multimodal): contexto do agente carrega mídia + usa derivado; flag multimodal_input"
```

---

### Task 8: Injection of the native part in turn (capability-gated)

**Files:**
- Create: `lib/agent-engine/agent/media-parts.ts`
- Modify: `lib/agent-engine/agent/inbound-turn.ts` (montagem de `openingMessages` ~L1150; prune no checkpoint ~L1230)
- Test: `tests/unit/agent-media-parts.test.ts`

**Interfaces:**
- Consumes: `modelCapabilities` (T2); `LeadContextMessage` with media fields (T7); admin storage (signed URL/bytes).
- Produces: `buildNativeMediaParts(args): Promise<Array<{type:'image',image:URL}|{type:'file',data:URL,mediaType:string}>>` — for the context's recent media INBOUND messages, if `capabilities` enables the modality, generates the part with **signed URL** (TTL 300s). Returns `[]` if flag off, provider unable, or no media.

- [ ] **Step 1: Write the test that fails**

```ts
// tests/unit/agent-media-parts.test.ts
import { describe, expect, it, vi } from "vitest";

import { buildNativeMediaParts } from "@/lib/agent-engine/agent/media-parts";

function signer(ok = true) {
  return {
    storage: {
      from: () => ({
        createSignedUrl: vi.fn(async (path: string) =>
          ok ? { data: { signedUrl: `https://signed/${path}` }, error: null } : { data: null, error: { message: "x" } },
        ),
      }),
    },
  };
}

const imgMsg = { direction: "inbound" as const, body: "[image]", sent_at: "t", type: "image", media_storage_path: "org/conv/m.jpg", media_mime: "image/jpeg" };
const pdfMsg = { direction: "inbound" as const, body: "[document]", sent_at: "t", type: "document", media_storage_path: "org/conv/m.pdf", media_mime: "application/pdf" };
const textMsg = { direction: "inbound" as const, body: "oi", sent_at: "t" };

describe("buildNativeMediaParts", () => {
  it("flag off → []", async () => {
    const parts = await buildNativeMediaParts({ messages: [imgMsg], provider: "anthropic", model: "claude", multimodalInput: false, admin: signer() as never });
    expect(parts).toEqual([]);
  });
  it("provider capaz + imagem → part image com signed URL", async () => {
    const parts = await buildNativeMediaParts({ messages: [imgMsg], provider: "anthropic", model: "claude-sonnet-4-6", multimodalInput: true, admin: signer() as never });
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ type: "image" });
  });
  it("pdf em provider com pdf → part file", async () => {
    const parts = await buildNativeMediaParts({ messages: [pdfMsg], provider: "google", model: "gemini-2.5-pro", multimodalInput: true, admin: signer() as never });
    expect(parts[0]).toMatchObject({ type: "file", mediaType: "application/pdf" });
  });
  it("provider incapaz (desconhecido) → [] (derivado cobre)", async () => {
    const parts = await buildNativeMediaParts({ messages: [imgMsg], provider: "nova-ia", model: "x", multimodalInput: true, admin: signer() as never });
    expect(parts).toEqual([]);
  });
  it("texto puro → []", async () => {
    const parts = await buildNativeMediaParts({ messages: [textMsg], provider: "anthropic", model: "claude", multimodalInput: true, admin: signer() as never });
    expect(parts).toEqual([]);
  });
  it("só a mídia inbound MAIS RECENTE entra (evita re-enviar histórico caro)", async () => {
    const older = { ...imgMsg, media_storage_path: "org/conv/old.jpg" };
    const parts = await buildNativeMediaParts({ messages: [older, imgMsg], provider: "anthropic", model: "claude", multimodalInput: true, admin: signer() as never, maxItems: 1 });
    expect(parts).toHaveLength(1);
    expect((parts[0] as { image: URL }).image.toString()).toContain("m.jpg");
  });
});
```

- [ ] **Step 2: Run and watch fail** — FAIL.

- [ ] **Step 3: Implementar**

```ts
// lib/agent-engine/agent/media-parts.ts
/**
 * Parte NATIVA de mídia para o turno (Onda 3, camada de aprimoramento).
 * Capability-gated: só emite image/file para provider+modelo conhecidos por
 * aceitá-los; caso contrário [] e o derivado textual (já no contexto) cobre.
 * Usa signed URL curta do bucket privado — o provider baixa, nunca base64.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { modelCapabilities } from "@/lib/agent-engine/edge/llm/capabilities";
import type { LeadContextMessage } from "@/lib/agent-engine/edge/crm/get-lead-context";

const SIGNED_TTL_S = 300;

export type NativeMediaPart =
  | { type: "image"; image: URL }
  | { type: "file"; data: URL; mediaType: string };

export interface BuildNativeMediaPartsArgs {
  messages: LeadContextMessage[];
  provider: string;
  model: string;
  multimodalInput: boolean;
  admin: SupabaseClient;
  /** teto de mídias anexadas (default 1: só a inbound mais recente). */
  maxItems?: number;
}

export async function buildNativeMediaParts(args: BuildNativeMediaPartsArgs): Promise<NativeMediaPart[]> {
  if (!args.multimodalInput) return [];
  const caps = modelCapabilities(args.provider, args.model);
  if (!caps.image && !caps.pdf) return [];

  const maxItems = args.maxItems ?? 1;
  // mais recentes primeiro (o array vem em ordem cronológica asc → reverse)
  const candidates = [...args.messages]
    .reverse()
    .filter((m) => m.direction === "inbound" && m.media_storage_path)
    .slice(0, maxItems);

  const parts: NativeMediaPart[] = [];
  for (const m of candidates) {
    const mime = (m.media_mime ?? "").split(";")[0]!.trim().toLowerCase();
    const isImage = m.type === "image" && mime.startsWith("image/") && caps.image;
    const isPdf = m.type === "document" && mime === "application/pdf" && caps.pdf;
    if (!isImage && !isPdf) continue;

    const signed = await args.admin.storage.from("whatsapp-media").createSignedUrl(m.media_storage_path!, SIGNED_TTL_S);
    if (signed.error || !signed.data?.signedUrl) continue;
    const url = new URL(signed.data.signedUrl);
    if (isImage) parts.push({ type: "image", image: url });
    else parts.push({ type: "file", data: url, mediaType: "application/pdf" });
  }
  return parts;
}
```

- [ ] **Step 4: Inject into `inbound-turn.ts`** — the assembly of `openingMessages` (L1150-1155) now includes the parts when available. Replace the block with:

```ts
  const openingText =
    openingSuffixes.length === 0 ? openingBase : `${openingBase}\n\n${openingSuffixes.join('\n\n')}`;
  const nativeParts = await buildNativeMediaParts({
    messages: effectiveContext.messages,
    provider: agentConfig?.provider ?? deps.llmCfg.defaultProvider ?? 'anthropic',
    model: agentConfig?.model ?? '',
    multimodalInput: agentConfig?.multimodalInput ?? false,
    admin: deps.crmCfg.supabase,
  });
  const openingMessages: ModelMessage[] =
    nativeParts.length === 0
      ? [{ role: 'user', content: openingText }]
      : [{ role: 'user', content: [{ type: 'text', text: openingText }, ...nativeParts] }];
```

Add import at the top of the file:

```ts
import { buildNativeMediaParts } from '@/lib/agent-engine/agent/media-parts';
```

> Adjust the accesses `effectiveContext.messages`, `deps.crmCfg.supabase` and `deps.llmCfg.defaultProvider` to the real shape (Explore confirmed `deps.crmCfg.supabase` = admin client and `effectiveContext` = o `LeadContext`). If `deps.llmCfg` does not have `defaultProvider`, use `'anthropic'` as a literal fallback — the `multimodalInput` flag only turns on when there is a published agent, which always has `provider`.

- [ ] **Step 5: Prune media at checkpoint** — in the closing call (~L1214-1236) that reuses `openingMessages`, ensure that the media piece is NOT re-sent (cost). Swap the reuse of `...openingMessages` for a text-only version:

```ts
  const openingTextOnly: ModelMessage[] = [{ role: 'user', content: openingText }];
  // ... no fechamento, usar openingTextOnly no lugar de openingMessages:
  //   [...openingTextOnly, ...responseMessages, { role:'user', content: CHECKPOINT_INSTRUCTION }]
```

(Declare `openingTextOnly` next to `openingMessages` in Step 4 and use it in the checkpoint block.)

- [ ] **Step 6: Run all + commit**

```bash
npm run typecheck
npx vitest run tests/unit/agent-media-parts.test.ts
npx vitest run
git add lib/agent-engine/agent/media-parts.ts lib/agent-engine/agent/inbound-turn.ts tests/unit/agent-media-parts.test.ts
git commit -m "feat(multimodal): injeta parte nativa no turno (capability-gated) + prune no checkpoint"
```

---

### Task 9: Real E2E proof — multimodal in ≥2 models + HANDOFF

**Files:**
- Modify: `HANDOFF-inbox-multimodal.md`
- Evidence: `.superpowers/evidence/inbox-multimodal-onda3-*.png`

- [ ] **Step 1: Environment** — dev server + WAHA + agent worker running; session WhatsApp WORKING; an agent published in the test org with `multimodal_input=true` and a valid BYOK credential (Anthropic). Commit the agent and branch worker by draining `event_log`.

- [ ] **Step 2: Proved derivation (SQL)** — send from the real WhatsApp: 1 image (e.g.: photo of a product), 1 voice audio (speaking an order), 1 PDF. Drain. SQL:

```sql
select type, media_derived_status, left(media_derived_text, 80) as derivado
from messages where organization_id = '<org>' and media_storage_path is not null
  and created_at > now() - interval '15 minutes' order by created_at desc;
```

Expected: `media_derived_status='ready'` and `media_derived_text` with coherent transcription/description/text.

- [ ] **Step 3: Agent understands the media (Claude)** — let the agent respond to the lead. In the conversation (Playwright), check that the agent's response demonstrates understanding of the content of the image/audio/PDF (e.g.: mentions the product in the photo, responds to the spoken request). Screenshot.

- [ ] **Step 4: MODEL-AGNOSTICISM Test** — change the agent's config to a second provider (OpenAI or Google) publishing a new version with `provider`/`model`/`credentialId` of the second provider (real BYOK credential provided by Rafael — ASK if none exists). Resend a media (or reprocess the shift) and verify that the agent responds by understanding the media with the SECOND model. Side-by-side screenshot. If Rafael only has credentials from one provider, prove the second via the textual derivative (which is model-agnostic by construction) + record that the native part of the 2nd provider was pending credentials.

- [ ] **Step 5: UX + suite + HANDOFF** — clean console; no explosive cost (the media comes after the cacheable prefix); `npm run typecheck` + `npm run lint` + `npx vitest run` green. Update `HANDOFF-inbox-multimodal.md` (Wave 3 → status, tests of the 2 models, Wave 3.1 video note). Commit.

---

## Self-review (feito na escrita)

- **Spec coverage (Wave 3):** universal layer (derived) = T4+T5+T6; uses derivative in context = T7; native layer capability-gated = T2+T8; multi-model (openai+google) = T3; flag per-agent = T1+T7; pluggable transcript = T4; columns = T1. Explicitly deferred video (Wave 3.1) — consistent with "flag off default" and absence of ffmpeg. Test ≥2 models = T9.
- **Guaranteed model-agnostic:** T6 fills derivative (text) for any org/provider; T7 injects this text into the context → any model reads it; T8 only ADDS native when capability confirms, conservative default (T2) never breaks new model.
- **No placeholders:** every step has code/command/expected. The two implementation notes (worker pool; `deps` shapes in inbound-turn) point to the existing pattern below, leaving no logic open.
- **Type consistency:** `ModelCapabilities{image,pdf}` (T2) used in T6/T8; `DeriveDeps` (T5) mounted on T6; `LeadContextMessage` extended (T7) consumed in T8; `MEDIA_DERIVE_CONSUMER_KEY` ditto T6; `multimodalInput` (T7) read at T8.
