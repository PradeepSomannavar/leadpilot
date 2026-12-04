import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { GET } from "@/app/api/v1/ai/turn-traces/route";
import { COLUNAS_DO_TRACO } from "@/lib/agent-engine/agent/recibo-do-traco";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: { AI_TELEMETRY_RETENTION_DAYS: undefined } }));

const ID = "b3201000-0000-4000-8000-000000000001";
const PERSONAL = "Pessoa Sintética recibo3201@example.test +5511999032010 123.456.789-09";
const SECRET = "sk-synthetic-3201-never-real-never-used";

function database(data: unknown[], error: unknown = null) {
  const query: Record<string, unknown> = {};
  for (const metodo of ["select", "eq", "gte", "lt", "order", "limit"]) query[metodo] = () => query;
  query.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data, error }).then(resolve);
  return { from: () => query };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: ID, idioma: "pt-BR" },
    org: { orgId: ID, role: "manager" },
  } as never);
});

const ask = () => GET(new NextRequest("http://localhost/api/v1/ai/turn-traces"));

describe("the reader delivers receipts and not the free text stored in the legacy", () => {
  it("designs technical content and removes arbitrary PII, secret, and JSON keys", async () => {
    vi.mocked(createClient).mockResolvedValue(
      database([
        {
          id: ID,
          job_id: ID,
          preview_run_id: null,
          conversation_id: ID,
          contact_id: ID,
          agent_id: ID,
          agent_version_id: ID,
          is_dry_run: false,
          status: "failed",
          abort_reason: PERSONAL,
          error_code: "TypeError",
          error_message: `${PERSONAL} ${SECRET}`,
          provider: "anthropic",
          model: "claude-sonnet-4-6",
          messages_sent: 0,
          historico_mensagens: null,
          tokens_in: 10,
          tokens_out: 5,
          cost_cents: 1,
          latency_ms: 25,
          skills: [{ nome: PERSONAL, versao_id: ID, gatilho: SECRET, extra: PERSONAL }],
          ferramentas: [
            {
              nome: "crm_get_contact",
              estado: "falhou",
              erro: `${PERSONAL} ${SECRET}`,
              duracao_ms: 12,
              arguments: { body: PERSONAL },
            },
            { nome: PERSONAL, estado: SECRET, erro: { body: PERSONAL }, duracao_ms: PERSONAL },
          ],
          ferramentas_truncadas: false,
          kb_sources: [{ id: ID, versao: ID, hash: "a".repeat(64), ligada: true, body: PERSONAL }],
          created_at: new Date().toISOString(),
          extra: PERSONAL,
        },
      ]) as never,
    );
    const answer = await ask();
    expect(answer.status).toBe(200);
    const payload = await answer.json();
    const text = JSON.stringify(payload);
    for (const prohibited of [
      PERSONAL,
      SECRET,
      "recibo3201@example.test",
      "arguments",
      "error_message",
      "extra",
      '"body"',
    ])
      expect(text).not.toContain(prohibited);
    const traco = payload.data.tracos[0];
    expect(traco).toMatchObject({
      id: ID,
      error_code: "TypeError",
      abort_reason: null,
      provider: "anthropic",
      model: "claude-sonnet-4-6",
      tokens_in: 10,
      tokens_out: 5,
    });
    expect(traco.ferramentas).toEqual([
      { nome: "crm_get_contact", estado: "falhou", erro: "internal_error", duracao_ms: 12 },
      { nome: null, estado: null, erro: "internal_error", duracao_ms: null },
    ]);
    expect(traco.skills).toEqual([{ versao_id: ID }]);
    expect(traco.kb_sources).toEqual([{ id: ID, versao: ID, hash: "a".repeat(64), ligada: true }]);
    expect(COLUNAS_DO_TRACO).not.toContain("error_message");
  });

  it("a free code does not become a receipt just because it fits in a string", async () => {
    vi.mocked(createClient).mockResolvedValue(
      database([
        {
          id: ID,
          status: "failed",
          error_code: PERSONAL,
          abort_reason: SECRET,
          ferramentas: [],
          skills: [],
          kb_sources: [],
        },
      ]) as never,
    );
    const payload = await (await ask()).json();
    expect(payload.data.tracos[0]).toMatchObject({
      error_code: "internal_error",
      abort_reason: null,
    });
    expect(JSON.stringify(payload)).not.toContain(PERSONAL);
    expect(JSON.stringify(payload)).not.toContain(SECRET);
  });

  it("a query error returns generic fail without echoing database values", async () => {
    vi.mocked(createClient).mockResolvedValue(
      database([], { message: `${PERSONAL} ${SECRET}` }) as never,
    );
    const answer = await ask();
    expect(answer.status).toBe(500);
    const payload = await answer.json();
    expect(payload).toMatchObject({ error: { code: "query_failed" } });
    expect(JSON.stringify(payload)).not.toContain(PERSONAL);
    expect(JSON.stringify(payload)).not.toContain(SECRET);
  });

  it("an unexpected query exception also respects the canonical response", async () => {
    vi.mocked(createClient).mockRejectedValue(new Error(`${PERSONAL} ${SECRET}`));
    const answer = await ask();
    expect(answer.status).toBe(500);
    const payload = await answer.json();
    expect(payload).toMatchObject({ error: { code: "query_failed" } });
    expect(JSON.stringify(payload)).not.toContain(PERSONAL);
    expect(JSON.stringify(payload)).not.toContain(SECRET);
  });
});
