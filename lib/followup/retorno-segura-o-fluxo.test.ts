import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import {
  folgaDepoisDoRetorno,
  PISO_DA_FOLGA_DEPOIS_DO_RETORNO_MS,
  reavaliarDepoisDoRetorno,
} from "./retorno-segura-o-fluxo";
import { createSupabaseSilenceSweepDb } from "./silence-sweep";

type Row = Record<string, unknown>;


function fakeAdmin(replies: Row[][]) {
  const queries: Array<Array<{ metodo: string; args: unknown[] }>> = [];
  const from = (table: string) => {
    const calls: Array<{ metodo: string; args: unknown[] }> = [{ metodo: "from", args: [table] }];
    const rows = replies[queries.length] ?? [];
    queries.push(calls);
    const chain: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "then") {
            return (resolve: (value: unknown) => unknown) => resolve({ data: rows, error: null });
          }
          return (...args: unknown[]) => {
            calls.push({ metodo: String(prop), args });
            return chain;
          };
        },
      },
    );
    return chain;
  };
  return { admin: { from } as unknown as SupabaseClient, consultas: queries };
}

const NOW = Date.now();

const when = (offsetMs: number) => new Date(NOW - offsetMs).toISOString();

const TIME = 3_600_000;
const DAY = 24 * TIME;

const SLACK_FLOW_OF_1_H = folgaDepoisDoRetorno(60);

describe("executed returns hold NEW enrollments (#2907)", () => {
  it("⭐ 1h flow: triggered 2h ago or live holds; after 4h releases", async () => {
    const { admin } = fakeAdmin([

      [{ contact_id: "c-vivo", next_run_at: when(-6 * TIME) }],


      [
        { contact_id: "c-recente", next_run_at: when(2 * TIME) },
        { contact_id: "c-antigo", next_run_at: when(5 * TIME) },
        { contact_id: "c-desabilitado-antes-da-hora", next_run_at: when(-3 * TIME) },
        { contact_id: null, next_run_at: when(1 * TIME) },
      ],
    ]);

    const holds = await createSupabaseSilenceSweepDb(admin).loadContatosComRetornoVivo("org-1", SLACK_FLOW_OF_1_H);

    expect(holds.has("c-vivo")).toBe(true);
    expect(holds.has("c-recente")).toBe(true);
    expect(holds.has("c-antigo")).toBe(false);
    expect(holds.has("c-desabilitado-antes-da-hora")).toBe(false);
    expect(holds.size).toBe(2);
  });

  it("PostgreSQL uses flow slack and already-fired one-shot returns", async () => {
    const { admin, consultas: queriesLocal } = fakeAdmin([
      [],
      [{ contact_id: "c-recente", next_run_at: when(2 * TIME) }],
    ]);

    await createSupabaseSilenceSweepDb(admin).loadContatosComRetornoVivo("org-1", SLACK_FLOW_OF_1_H);

    expect(queriesLocal).toHaveLength(2);
    const callsLocal = queriesLocal[1]!;
    expect(callsLocal[0]).toEqual({ metodo: "from", args: ["cron_jobs"] });
    expect(callsLocal).toContainEqual({ metodo: "eq", args: ["organization_id", "org-1"] });
    expect(callsLocal).toContainEqual({ metodo: "eq", args: ["kind", "at"] });
    expect(callsLocal).toContainEqual({ metodo: "eq", args: ["job_kind", "followup_turn"] });
    expect(callsLocal).toContainEqual({ metodo: "eq", args: ["enabled", false] });
    expect(callsLocal).toContainEqual({ metodo: "is", args: ["cancelled_at", null] });
    expect(callsLocal).toContainEqual({ metodo: "is", args: ["last_error", null] });


    expect(callsLocal).toContainEqual({ metodo: "is", args: ["payload->>followup_enrollment_id", null] });

    const cut = callsLocal.find((c) => c.metodo === "gt" && c.args[0] === "next_run_at");
    expect(cut, "a consulta precisa cortar o retorno disparado fora da folga").toBeDefined();
    const limit = Date.parse(String(cut!.args[1]));
    expect(Math.abs(NOW - 4 * TIME - limit)).toBeLessThan(30_000);

    const notExpired = callsLocal.find((c) => c.metodo === "lte" && c.args[0] === "next_run_at");
    expect(notExpired, "retorno ainda no futuro não saiu — não pode segurar").toBeDefined();
    expect(Math.abs(NOW - Date.parse(String(notExpired!.args[1])))).toBeLessThan(30_000);
  });

  it("control: no return holds nobody", async () => {
    const { admin } = fakeAdmin([[], []]);
    const holdsLocal = await createSupabaseSilenceSweepDb(admin).loadContatosComRetornoVivo("org-1", SLACK_FLOW_OF_1_H);
    expect(holdsLocal.size).toBe(0);
  });
});

describe("slack follows flow trigger with 4h minimum (#3692)", () => {
  it("⭐ 40min and 1h flows wait 4h; 3-day flows wait 3 days", () => {
    expect(PISO_DA_FOLGA_DEPOIS_DO_RETORNO_MS).toBe(4 * TIME);
    expect(folgaDepoisDoRetorno(40)).toBe(4 * TIME);
    expect(folgaDepoisDoRetorno(60)).toBe(4 * TIME);
    expect(folgaDepoisDoRetorno(3 * 24 * 60)).toBe(3 * DAY);
  });

  it("already-running enrollment in same account releases from return", () => {
    const returnValue = "2026-09-30T12:00:00.000Z";
    expect(reavaliarDepoisDoRetorno(returnValue, 40)).toBe("2026-09-30T16:00:00.000Z");
    expect(reavaliarDepoisDoRetorno(returnValue, 60)).toBe("2026-09-30T16:00:00.000Z");
    expect(reavaliarDepoisDoRetorno(returnValue, 3 * 24 * 60)).toBe("2026-10-03T12:00:00.000Z");
  });

  it("3-day flows with returns fired 2 days ago still hold new enrollments", async () => {
    const { admin, consultas: queriesLocal2 } = fakeAdmin([[], [{ contact_id: "c-dois-dias", next_run_at: when(2 * DAY) }]]);
    const holdsLocal2 = await createSupabaseSilenceSweepDb(admin).loadContatosComRetornoVivo(
      "org-1",
      folgaDepoisDoRetorno(3 * 24 * 60),
    );
    expect(holdsLocal2.has("c-dois-dias")).toBe(true);
    const cutLocal = queriesLocal2[1]!.find((c) => c.metodo === "gt" && c.args[0] === "next_run_at");
    expect(Math.abs(NOW - 3 * DAY - Date.parse(String(cutLocal!.args[1])))).toBeLessThan(30_000);
  });
});
