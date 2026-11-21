import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import {
  folgaDepoisDoRetorno,
  PISO_DA_FOLGA_DEPOIS_DO_RETORNO_MS,
  reavaliarDepoisDoRetorno,
} from "./retorno-segura-o-fluxo";
import { createSupabaseSilenceSweepDb } from "./silence-sweep";

type Linha = Record<string, unknown>;

/** Fake no desenho de `silence-sweep-inscricao-viva-query.test.ts`: grava a cadeia, não filtra (filtrar é do Postgres). */
function fakeAdmin(respostas: Linha[][]) {
  const consultas: Array<Array<{ metodo: string; args: unknown[] }>> = [];
  const from = (tabela: string) => {
    const chamadas: Array<{ metodo: string; args: unknown[] }> = [{ metodo: "from", args: [tabela] }];
    const rows = respostas[consultas.length] ?? [];
    consultas.push(chamadas);
    const chain: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "then") {
            return (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
          }
          return (...args: unknown[]) => {
            chamadas.push({ metodo: String(prop), args });
            return chain;
          };
        },
      },
    );
    return chain;
  };
  return { admin: { from } as unknown as SupabaseClient, consultas };
}

const AGORA = Date.now();
/** `next_run_at` relativo ao agora do teste — 2 h e 5 h ficam longe da borda de 4 h. */
const quando = (deslocamentoMs: number) => new Date(AGORA - deslocamentoMs).toISOString();

const HORA = 3_600_000;
const DIA = 24 * HORA;
/** Fluxo de silêncio de 1 h: a folga é o piso de 4 h. */
const FOLGA_FLUXO_DE_1H = folgaDepoisDoRetorno(60);

describe("o retorno já executado segura a inscrição NOVA (issue #2907)", () => {
  it("⭐ fluxo de 1 h: disparado há 2 h ainda segura; vivo segura; depois de 4 h não segura", async () => {
    const { admin } = fakeAdmin([
      // 1ª consulta: retornos VIVOS (agendados, `enabled=true`).
      [{ contact_id: "c-vivo", next_run_at: quando(-6 * HORA) }],
      // 2ª consulta: retornos já DISPARADOS. O fake devolve tudo — quem corta a
      // janela da folga é a régua; o Postgres já corta antes (ver o teste seguinte).
      [
        { contact_id: "c-recente", next_run_at: quando(2 * HORA) },
        { contact_id: "c-antigo", next_run_at: quando(5 * HORA) },
        { contact_id: "c-desabilitado-antes-da-hora", next_run_at: quando(-3 * HORA) },
        { contact_id: null, next_run_at: quando(1 * HORA) },
      ],
    ]);

    const segura = await createSupabaseSilenceSweepDb(admin).loadContatosComRetornoVivo("org-1", FOLGA_FLUXO_DE_1H);

    expect(segura.has("c-vivo")).toBe(true);
    expect(segura.has("c-recente")).toBe(true);
    expect(segura.has("c-antigo")).toBe(false);
    expect(segura.has("c-desabilitado-antes-da-hora")).toBe(false);
    expect(segura.size).toBe(2);
  });

  it("a régua que o Postgres recebe: a folga do fluxo como janela, e só o one-shot de retorno já disparado", async () => {
    const { admin, consultas } = fakeAdmin([
      [],
      [{ contact_id: "c-recente", next_run_at: quando(2 * HORA) }],
    ]);

    await createSupabaseSilenceSweepDb(admin).loadContatosComRetornoVivo("org-1", FOLGA_FLUXO_DE_1H);

    expect(consultas).toHaveLength(2);
    const chamadas = consultas[1]!;
    expect(chamadas[0]).toEqual({ metodo: "from", args: ["cron_jobs"] });
    expect(chamadas).toContainEqual({ metodo: "eq", args: ["organization_id", "org-1"] });
    expect(chamadas).toContainEqual({ metodo: "eq", args: ["kind", "at"] });
    expect(chamadas).toContainEqual({ metodo: "eq", args: ["job_kind", "followup_turn"] });
    expect(chamadas).toContainEqual({ metodo: "eq", args: ["enabled", false] });
    expect(chamadas).toContainEqual({ metodo: "is", args: ["cancelled_at", null] });
    expect(chamadas).toContainEqual({ metodo: "is", args: ["last_error", null] });
    // O turno de um passo de fluxo mora na mesma tabela e no mesmo job_kind;
    // contá-lo faria cada fluxo segurar a si mesmo.
    expect(chamadas).toContainEqual({ metodo: "is", args: ["payload->>followup_enrollment_id", null] });

    const corte = chamadas.find((c) => c.metodo === "gt" && c.args[0] === "next_run_at");
    expect(corte, "a consulta precisa cortar o retorno disparado fora da folga").toBeDefined();
    const limite = Date.parse(String(corte!.args[1]));
    expect(Math.abs(AGORA - 4 * HORA - limite)).toBeLessThan(30_000);

    const naoVencido = chamadas.find((c) => c.metodo === "lte" && c.args[0] === "next_run_at");
    expect(naoVencido, "retorno ainda no futuro não saiu — não pode segurar").toBeDefined();
    expect(Math.abs(AGORA - Date.parse(String(naoVencido!.args[1])))).toBeLessThan(30_000);
  });

  it("controle: sem retorno nenhum, ninguém é segurado", async () => {
    const { admin } = fakeAdmin([[], []]);
    const segura = await createSupabaseSilenceSweepDb(admin).loadContatosComRetornoVivo("org-1", FOLGA_FLUXO_DE_1H);
    expect(segura.size).toBe(0);
  });
});

describe("a folga segue o gatilho do fluxo, com piso de 4 h (PR #3692)", () => {
  it("⭐ 40 min (o fluxo da #2907) espera 4 h; 1 h espera 4 h; 3 dias esperam 3 dias", () => {
    expect(PISO_DA_FOLGA_DEPOIS_DO_RETORNO_MS).toBe(4 * HORA);
    expect(folgaDepoisDoRetorno(40)).toBe(4 * HORA);
    expect(folgaDepoisDoRetorno(60)).toBe(4 * HORA);
    expect(folgaDepoisDoRetorno(3 * 24 * 60)).toBe(3 * DIA);
  });

  it("a inscrição que já andava solta na mesma conta, a partir do retorno", () => {
    const retorno = "2026-09-30T12:00:00.000Z";
    expect(reavaliarDepoisDoRetorno(retorno, 40)).toBe("2026-09-30T16:00:00.000Z");
    expect(reavaliarDepoisDoRetorno(retorno, 60)).toBe("2026-09-30T16:00:00.000Z");
    expect(reavaliarDepoisDoRetorno(retorno, 3 * 24 * 60)).toBe("2026-10-03T12:00:00.000Z");
  });

  it("fluxo de 3 dias: o retorno disparado há 2 dias ainda segura a inscrição nova", async () => {
    const { admin, consultas } = fakeAdmin([[], [{ contact_id: "c-dois-dias", next_run_at: quando(2 * DIA) }]]);
    const segura = await createSupabaseSilenceSweepDb(admin).loadContatosComRetornoVivo(
      "org-1",
      folgaDepoisDoRetorno(3 * 24 * 60),
    );
    expect(segura.has("c-dois-dias")).toBe(true);
    const corte = consultas[1]!.find((c) => c.metodo === "gt" && c.args[0] === "next_run_at");
    expect(Math.abs(AGORA - 3 * DIA - Date.parse(String(corte!.args[1])))).toBeLessThan(30_000);
  });
});
