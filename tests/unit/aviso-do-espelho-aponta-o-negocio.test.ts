import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  abreAvisoDoEspelhoRecusado,
  mirrorLeadStageToCrm,
} from "@/lib/agent-engine/edge/crm/move-lead-stage";

const CONTACT = "contato-1";
const DEAL = "negocio-1";
const cfg = { supabase: {} as never } as never;

function databaseThatRecords() {
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  const db = {
    query: async (sql: string, params: unknown[]) => {
      calls.push({ sql, params });
      return { rows: [] };
    },
  };
  return { db: db as never, chamadas: calls };
}

describe("the mirror returns the business that sync resolved", () => {
  it("loss for no reason: the result carries the BUSINESS id, not the contact's", async () => {
    const sync = vi.fn(async () => ({
      moveu: false as const,
      motivo: "perda_sem_motivo" as const,
      leadId: DEAL,
    }));
    const r = await mirrorLeadStageToCrm(
      {} as never,
      cfg,
      { tenantId: "org-1", leadId: CONTACT, toStage: "lost" as never },
      { sync: sync as never },
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.negocioId).toBe(DEAL);
  });

  it("without business resolved (bank out), don't invent a", async () => {
    const sync = vi.fn(async () => ({
      moveu: false as const,
      motivo: "indisponivel" as const,
      detalhe: "fetch failed",
    }));
    const r = await mirrorLeadStageToCrm(
      {} as never,
      cfg,
      { tenantId: "org-1", leadId: CONTACT, toStage: "lost" as never },
      { sync: sync as never },
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.negocioId).toBeUndefined();
  });
});

describe("the recorded notice references the business", () => {
  it("with the deal resolved, ref = ('lead', deal)", async () => {
    const { db, chamadas: calls } = databaseThatRecords();
    await abreAvisoDoEspelhoRecusado(db, "org-1", {
      negocioId: DEAL,
      motivo: "perda_sem_motivo",
      detalhe: "d",
      etapaDeDestino: "Lost",
    });
    expect(calls).toHaveLength(1);


    expect(calls[0]!.params.slice(5, 7)).toEqual(["lead", DEAL]);
  });

  it("without business, the notice goes out without reference — the contact is never labeled as business", async () => {
    const { db, chamadas: calls } = databaseThatRecords();
    await abreAvisoDoEspelhoRecusado(db, "org-1", {
      motivo: "crm_unavailable",
      detalhe: "d",
      etapaDeDestino: "Lost",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.params.slice(5, 7)).toEqual([null, null]);
  });

  it("all the way: the contact enters the mirror and the DEAL comes out at the notice", async () => {
    const sync = vi.fn(async () => ({
      moveu: false as const,
      motivo: "perda_sem_motivo" as const,
      leadId: DEAL,
    }));
    const mirror = await mirrorLeadStageToCrm(
      {} as never,
      cfg,
      { tenantId: "org-1", leadId: CONTACT, toStage: "lost" as never },
      { sync: sync as never },
    );
    if (mirror.ok) throw new Error("o espelho devia recusar");

    const { db, chamadas: calls } = databaseThatRecords();
    await abreAvisoDoEspelhoRecusado(db, "org-1", {
      ...(mirror.negocioId !== undefined ? { negocioId: mirror.negocioId } : {}),
      motivo: mirror.reason,
      detalhe: mirror.detail,
      etapaDeDestino: "lost",
    });
    expect(calls[0]!.params[6]).toBe(DEAL);
    expect(calls[0]!.params).not.toContain(CONTACT);
  });
});

describe("the wiring on the agent's shift", () => {
  it("the shift passes the mirror business to the notice, not the `leadId` (contact_id)", () => {
    const source = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
    const i = source.indexOf("await abreAvisoDoEspelhoRecusado(pool, tenantId, {");
    expect(i).toBeGreaterThan(-1);
    const call = source.slice(i, source.indexOf("});", i));
    expect(call).toMatch(/negocioId: mirror\.negocioId/);
    expect(call).not.toMatch(/^\s*leadId,?\s*$/m);
  });
});
