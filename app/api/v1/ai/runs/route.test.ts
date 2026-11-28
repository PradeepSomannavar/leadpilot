import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  JEV_FALHOU_AO_LADO,
  JEV_FALHOU_E_A_IA_COBRIU,
  JEV_FALHOU_SEM_RESERVA,
  O_QUE_FAZER_DO_JEV,
} from "@/lib/ai/decisao/textos";
import { CONFERENCIA_DE_CAMPO, PEDIDOS_DO_CLIENTE } from "@/lib/ai/decisao/tarefas";
import { PONTO_POR_ID } from "@/lib/ai/pontos/registro";
import { EXPLICACAO_DA_ORIGEM } from "@/lib/ai/pontos/resolver";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

import { GET } from "./route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";

function rowOf(over: Record<string, unknown>) {
  return {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    purpose: "sentiment_classify",
    provider: "anthropic",
    model: "anthropic/claude-haiku-4-5",
    status: "ok",
    error_code: null,
    error_message: null,
    http_status: null,
    origem_da_escolha: null,
    input_tokens: 10,
    output_tokens: 2,
    cost_cents: 0.01,
    latency_ms: 300,
    created_at: "2026-09-23T12:00:00Z",
    ...over,
  };
}

let filters: Array<[string, unknown]>;
let rows: ReturnType<typeof rowOf>[];

beforeEach(() => {
  filters = [];
  rows = [];
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u", idioma: "en" },
    org: { orgId: ORG, role: "manager" },
  } as unknown as Awaited<ReturnType<typeof requireRole>>);
  const chain = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return chain;
    },
    or: (expression: string) => {
      filters.push(["or", expression]);
      return chain;
    },
    then: (resolve: (r: unknown) => unknown) => resolve({ data: rows, error: null }),
  };
  vi.mocked(createClient).mockResolvedValue({
    from: (table: string) => {
      expect(table).toBe("llm_calls");
      return chain;
    },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
});

async function request(query = "") {
  const res = await GET(new NextRequest(`http://localhost/api/v1/ai/runs${query}`));
  return { status: res.status, corpo: await res.json() };
}

describe("GET /api/v1/ai/runs", () => {
  it("?provider= becomes a filter in the query, and the organization is the session's", async () => {
    const { status } = await request("?provider=anthropic");
    expect(status).toBe(200);
    expect(filters).toContainEqual(["provider", "anthropic"]);
    expect(filters).toContainEqual(["organization_id", ORG]);
  });

  it("'Only Jev' also brings the rows of the backup that covered it", async () => {
    // The card counts "Times your usual AI covered for Jev" and its link
    // comes here: filtering only by provider hid exactly those rows.
    await request("?provider=typesafe");
    expect(filters).toContainEqual(["or", "provider.eq.typesafe,origem_da_escolha.eq.reserva_do_jev"]);
    expect(filters).toContainEqual(["organization_id", ORG]);
  });

  it("control: without ?provider=, no provider filter", async () => {
    await request();
    expect(filters.some(([column]) => column === "provider")).toBe(false);
  });

  it("the provider arrives with a human name; unknown ones come out as they are", async () => {
    rows = [
      rowOf({ provider: "typesafe", model: "typesafe/jev-1.13.0", origem_da_escolha: "jev" }),
      rowOf({ provider: "anthropic" }),
      rowOf({ provider: "fornecedor-que-saiu" }),
    ];
    const { corpo: body } = await request();
    expect(body.data.execucoes.map((e: { provedorRotulo: string }) => e.provedorRotulo)).toEqual([
      "Jev (TypeSafe AI)",
      "Anthropic (Claude)",
      "fornecedor-que-saiu",
    ]);
  });

  it("the business's field check (#2234) arrives with a human name and its reason, on success and on failure", async () => {
    rows = [
      rowOf({ purpose: CONFERENCIA_DE_CAMPO.purpose, provider: "typesafe", model: "typesafe/jev-1.13.0", origem_da_escolha: "jev" }),
      rowOf({
        purpose: CONFERENCIA_DE_CAMPO.purpose,
        provider: "typesafe",
        status: "erro",
        error_code: "jev_sem_credito",
        origem_da_escolha: "jev_observacao",
      }),
    ];
    const { corpo: body } = await request();
    const [ok, failure] = body.data.execucoes;
    expect(ok).toMatchObject({ pontoRotulo: CONFERENCIA_DE_CAMPO.rotulo, porQueEsteModelo: CONFERENCIA_DE_CAMPO.porQue });
    expect(failure).toMatchObject({
      pontoRotulo: CONFERENCIA_DE_CAMPO.rotulo,
      consequencia: null,
      porQueEsteModelo: CONFERENCIA_DE_CAMPO.porQueNaFalha,
    });
  });

  it("the backup that covered Jev carries no consequence; a failure with no backup does", async () => {
    rows = [
      rowOf({ origem_da_escolha: "reserva_do_jev" }),
      rowOf({
        provider: "typesafe",
        model: "typesafe/jev-1.13.0",
        status: "erro",
        error_code: "jev_credencial_invalida",
        origem_da_escolha: "jev",
      }),
    ];
    const { corpo: body } = await request();
    const [backup, failure] = body.data.execucoes;

    expect(backup.consequencia).toBeNull();
    expect(backup.porQueEsteModelo).toBe(EXPLICACAO_DA_ORIGEM.reserva_do_jev);

    expect(failure.consequencia).toBe(PONTO_POR_ID.get("sentiment_classify")?.sintomaDeFalha);
    expect(failure.oQueFazer).toBe(O_QUE_FAZER_DO_JEV.jev_credencial_invalida);
    // "Jev decided" would be false on the only row where nobody measured.
    expect(failure.porQueEsteModelo).toBe(JEV_FALHOU_SEM_RESERVA);
  });

  it("Jev's row states the fact: it decided, only observed, or it was a test", async () => {
    rows = [
      rowOf({ provider: "typesafe", model: "typesafe/jev-1.13.0", origem_da_escolha: "jev" }),
      rowOf({ provider: "typesafe", model: "typesafe/jev-1.13.0", origem_da_escolha: "jev_observacao" }),
      rowOf({ purpose: "intent_router", provider: "typesafe", model: "typesafe/jev-1.13.0", origem_da_escolha: "jev_teste" }),
    ];
    const { corpo: body } = await request("?provider=typesafe");
    expect(body.data.execucoes.map((e: { porQueEsteModelo: string }) => e.porQueEsteModelo)).toEqual([
      "Jev decided.",
      "Jev observed: its response was logged for comparison, and it didn't decide anything.",
      // The click on "Test classification" doesn't enter the comparison (R5).
      "Test on the router screen — not included in the comparison.",
    ]);
  });

  it("the router deciding coverage says the usual AI decided in its place, without inventing a consequence", async () => {
    rows = [
      rowOf({
        purpose: "intent_router",
        provider: "typesafe",
        model: "typesafe/jev-1.13.0",
        status: "erro",
        error_code: "jev_provedor_indisponivel",
        origem_da_escolha: "reserva_do_jev",
        input_tokens: 0,
        output_tokens: 0,
        cost_cents: 0,
      }),
    ];
    const { corpo: body } = await request("?provider=typesafe");
    const [coverage] = body.data.execucoes;
    expect(PONTO_POR_ID.get("intent_router")?.sintomaDeFalha).toBeTruthy();
    expect(coverage.consequencia).toBeNull();
    expect(coverage.porQueEsteModelo).toBe(JEV_FALHOU_E_A_IA_COBRIU);
    expect(coverage.oQueFazer).toBe(O_QUE_FAZER_DO_JEV.jev_provedor_indisponivel);
  });

  it.each(["jev_sem_credencial", "jev_disjuntor_aberto"] as const)(
    "coverage where nothing reached the network (%s) explains what happened",
    async (code) => {
      rows = [
        rowOf({
          purpose: "intent_router",
          provider: "typesafe",
          model: "typesafe/jev-1.13.0",
          status: "erro",
          error_code: code,
          origem_da_escolha: "reserva_do_jev",
          input_tokens: 0,
          output_tokens: 0,
          cost_cents: 0,
        }),
      ];
      const { corpo: body } = await request("?provider=typesafe");
      const [coverage] = body.data.execucoes;
      expect(coverage.consequencia).toBeNull();
      expect(coverage.porQueEsteModelo).toBe(JEV_FALHOU_E_A_IA_COBRIU);
      expect(coverage.oQueFazer).toBe(O_QUE_FAZER_DO_JEV[code]);
    },
  );

  it("Jev's failure in manipulation claims no consequence: the usual AI kept deciding", async () => {
    // The row `lib/ai/decisao/manipulacao.ts` writes when the key is refused
    // (the same one `tests/invariants/jev-manipulacao-no-turno.test.ts` reads from the database).
    rows = [
      rowOf({
        purpose: "jailbreak_detect",
        provider: "typesafe",
        model: "typesafe/jev-1.13.0",
        status: "erro",
        error_code: "jev_credencial_invalida",
        http_status: 401,
        origem_da_escolha: "jev_observacao",
        input_tokens: 0,
        output_tokens: 0,
        cost_cents: 0,
      }),
    ];
    const { corpo: body } = await request();
    const [failure] = body.data.execucoes;
    // Control: the point HAS a failure symptom — it's what the screen used to claim.
    expect(PONTO_POR_ID.get("jailbreak_detect")?.sintomaDeFalha).toBeTruthy();
    expect(failure.consequencia).toBeNull();
    expect(failure.oQueFazer).toBe(O_QUE_FAZER_DO_JEV.jev_credencial_invalida);
    expect(failure.porQueEsteModelo).toBe(JEV_FALHOU_AO_LADO);
    expect(body.data.resumo.erros).toBe(1);
  });

  it("Jev's row in the follow-up reply gives the point's name, that it only observed, and its failure doesn't block the follow-up", async () => {
    const followupRow = { purpose: "followup_classify", provider: "typesafe", model: "typesafe/jev-1.13.0", origem_da_escolha: "jev_observacao" };
    rows = [
      rowOf(followupRow),
      rowOf({ ...followupRow, status: "erro", error_code: "jev_sem_credito", http_status: 402, input_tokens: 0, output_tokens: 0, cost_cents: 0 }),
    ];
    const { corpo: body } = await request();
    const [measured, failure] = body.data.execucoes;
    expect(measured.pontoRotulo).toBe("Read the follow-up reply");
    expect(measured.porQueEsteModelo).toBe(EXPLICACAO_DA_ORIGEM.jev_observacao);
    expect(failure.pontoRotulo).toBe("Read the follow-up reply");
    // Control: the point HAS a symptom ("the follow-up gets stuck") — and Jev's failure doesn't cause it.
    expect(PONTO_POR_ID.get("followup_classify")?.sintomaDeFalha).toBeTruthy();
    expect(failure.consequencia).toBeNull();
    expect(failure.porQueEsteModelo).toBe(JEV_FALHOU_AO_LADO);
    expect(failure.oQueFazer).toBe(O_QUE_FAZER_DO_JEV.jev_sem_credito);
  });

  it("observation with the usual AI down: its failure claims no consequence that didn't happen", async () => {
    rows = [rowOf({ status: "erro", error_code: "provedor_indisponivel", origem_da_escolha: "jev_cobriu" })];
    const { corpo: body } = await request();
    const [aiRow] = body.data.execucoes;
    expect(aiRow.consequencia).toBeNull();
    expect(aiRow.oQueFazer).not.toBeNull();
    expect(aiRow.porQueEsteModelo).toBe(EXPLICACAO_DA_ORIGEM.jev_cobriu);
  });
});
