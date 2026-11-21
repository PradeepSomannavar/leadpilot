import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { WARMUP_PULADO } from "@/lib/ai/pacing-knobs";
import { dispatchWahaEvent, type WahaEnvelope } from "@/lib/waha/ingest";

/** Toda escrita que o caminho de produção fez, para conferir o payload. */
interface Escrita {
  tabela: string;
  op: string;
  payload?: unknown;
}
const escritas: Escrita[] = [];

const linha: Record<string, unknown> = {
  id: "sess-1",
  organization_id: "org-1",
  status: "STARTING",
  warmup_started_at: null,
  warmup_completed_at: null,
  display_name: "Sales",
  phone_number: null,
};

let knobs: Record<string, unknown> | null = null;
let erroDosKnobs: { message: string } | null = null;

const DIA = 86_400_000;
const diasAtras = (n: number) => new Date(Date.now() - n * DIA).toISOString();

/** É assim que o Postgres calcula `is_warmup_complete` — derivada, nunca gravada. */
function derivarFlagGerada(): void {
  linha.is_warmup_complete = linha.warmup_completed_at !== null;
}

function reiniciar(): void {
  escritas.length = 0;
  linha.status = "STARTING";
  linha.warmup_started_at = null;
  linha.warmup_completed_at = null;
  linha.display_name = "Sales";
  linha.phone_number = null;
  knobs = null;
  erroDosKnobs = null;
  derivarFlagGerada();
}

function chain(tabela: string, op: string, payload?: unknown): Record<string, unknown> {
  escritas.push({ tabela, op, payload });
  if (tabela === "channel_sessions" && op === "update" && payload && typeof payload === "object") {
    Object.assign(linha, payload);
    derivarFlagGerada();
  }
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(_alvo, prop) {
        if (prop === "maybeSingle" && tabela === "channel_knobs")
          return async () => ({ data: erroDosKnobs ? null : knobs, error: erroDosKnobs });
        if (prop === "maybeSingle")
          return async () => ({ data: { ...linha, escalated_status: null }, error: null });
        if (prop === "then")
          return (ok: (v: unknown) => unknown) => ok({ data: null, error: null });
        return () => proxy;
      },
    },
  );
  return proxy;
}

const admin = {
  from: (tabela: string) => ({
    select: () => chain(tabela, "select"),
    update: (payload: unknown) => chain(tabela, "update", payload),
    insert: (payload: unknown) => chain(tabela, "insert", payload),
    upsert: (payload: unknown) => chain(tabela, "upsert", payload),
  }),
  rpc: async () => ({ data: null, error: null }),
} as never;

/** A sessão COMO A ROTA LÊ — do banco, não o objeto que o evento anterior gravou. */
function sessaoDaRota(): never {
  return { ...linha } as never;
}

function envelope(status: string): WahaEnvelope {
  return { event: "session.status", session: "default", payload: { status } };
}

async function despacha(status: string): Promise<void> {
  await dispatchWahaEvent(admin, sessaoDaRota(), envelope(status), `req-${status}`);
}

describe("o escritor de warmup_started_at (#2432)", () => {
  it("a primeira WORKING grava o início do aquecimento", async () => {
    reiniciar();
    await despacha("WORKING");

    expect(
      linha.warmup_started_at,
      "warmup_started_at continua null: a spec 03 manda gravar na primeira transição " +
        "para WORKING e nenhum código de produção grava esta coluna",
    ).toEqual(expect.any(String));
    expect(
      escritas.some((e) => e.tabela === "channel_sessions" && e.op === "update"),
      "o UPDATE de channel_sessions nem saiu",
    ).toBe(true);
  });

  it("nenhum outro status grava o início — é a PRIMEIRA transição para WORKING", async () => {
    reiniciar();
    for (const status of ["STARTING", "SCAN_QR_CODE", "STOPPED", "FAILED"]) {
      await despacha(status);
    }

    expect(
      linha.warmup_started_at,
      "grava o início do aquecimento num status que não é WORKING",
    ).toBeNull();
    expect(
      linha.is_warmup_complete,
      "conclui um aquecimento que não começou",
    ).toBe(false);
  });

  it("número de um dia: a reconexão NÃO conclui o aquecimento", async () => {
    reiniciar();
    knobs = { number_activated_at: diasAtras(1), warmup_daily_caps: null };
    // Conectou, caiu e voltou no mesmo dia: duas WORKING seguidas.
    await despacha("WORKING");
    await despacha("WORKING");

    expect(
      linha.warmup_completed_at,
      "a segunda WORKING concluiu o aquecimento de um número de um dia — é a " +
        "conclusão por 'próxima WORKING' que a #2432 trocou pela régua do ritmo",
    ).toBeNull();
    expect(linha.is_warmup_complete).toBe(false);
  });

  it("sem knobs salvos o número conta como novo — reconexão não conclui", async () => {
    reiniciar();
    await despacha("WORKING");
    await despacha("WORKING");

    expect(linha.warmup_completed_at, "concluiu sem idade declarada (idade 0)").toBeNull();
  });

  it("número com idade declarada além do último degrau fica aquecido", async () => {
    reiniciar();
    knobs = { number_activated_at: diasAtras(40), warmup_daily_caps: null };
    await despacha("WORKING");

    expect(linha.warmup_started_at, "o início não foi gravado").toEqual(expect.any(String));
    expect(
      linha.is_warmup_complete,
      "o controle de ritmo já não põe teto neste número, e a marca diz que não aquecido",
    ).toBe(true);
  });

  it("'pular o aquecimento' ligado fica aquecido desde o dia 0", async () => {
    reiniciar();
    knobs = { number_activated_at: diasAtras(0), warmup_daily_caps: WARMUP_PULADO };
    await despacha("WORKING");

    expect(linha.is_warmup_complete, "o dono pulou o aquecimento e a marca ignorou").toBe(true);
  });

  it("falha ao ler os knobs não conclui — o erro vai para o lado seguro", async () => {
    reiniciar();
    knobs = { number_activated_at: diasAtras(40), warmup_daily_caps: null };
    erroDosKnobs = { message: "boom" };
    await despacha("WORKING");

    expect(linha.warmup_started_at, "a falha nos knobs levou junto o início").toEqual(
      expect.any(String),
    );
    expect(linha.is_warmup_complete, "concluiu sem conseguir ler a régua").toBe(false);
  });

  it("ninguém atribui a coluna gerada — atribuir aborta o UPDATE INTEIRO", async () => {
    reiniciar();
    knobs = { number_activated_at: diasAtras(40), warmup_daily_caps: null };
    await despacha("WORKING");
    expect(linha.is_warmup_complete, "o caminho de conclusão nem executou").toBe(true);

    const atribuemAGerada = escritas.filter(
      (e) =>
        e.tabela === "channel_sessions" &&
        e.op === "update" &&
        typeof e.payload === "object" &&
        e.payload !== null &&
        "is_warmup_complete" in e.payload,
    );

    expect(
      atribuemAGerada,
      "atribuir is_warmup_complete aborta o UPDATE inteiro — inclusive o status, que " +
        "nada tem a ver com o aquecimento, e o espelho do canal congela sem erro visível",
    ).toHaveLength(0);
  });
});
