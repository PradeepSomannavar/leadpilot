import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  abreAvisoDoEspelhoRecusado,
  avisoDoEspelhoRecusado,
} from "@/lib/agent-engine/edge/crm/move-lead-stage";

const STAGE = "Lost";

describe("the stage of loss for no reason becomes ACTION for the human, not an incident", () => {
  it("the notice talks about LOST business and informing the reason", () => {
    const notice = avisoDoEspelhoRecusado({
      motivo: "perda_sem_motivo",
      detalhe: "a etapa de destino fecha o negócio como perdido",
      etapaDeDestino: STAGE,
    });

    expect(notice).not.toBeNull();
    expect(notice!.title.toLowerCase()).toContain("deal as lost");
    expect(notice!.title.toLowerCase()).toContain("reason");
    expect(notice!.body).toContain("requires a reason");
  });

  it("the instruction leads to the action that ASKS why — not the drag, which returns the card", () => {
    const notice = avisoDoEspelhoRecusado({
      motivo: "perda_sem_motivo",
      detalhe: "d",
      etapaDeDestino: STAGE,
    });
    const ACTION = "Mark as lost";

    expect(notice!.body).toContain(`"${ACTION}"`);
    expect(notice!.body).not.toMatch(/mova o card/i);


    const menu = readFileSync(
      join(process.cwd(), "components/kanban/KanbanCardActions.tsx"),
      "utf8",
    );
    expect(menu).toContain(`t("${ACTION}")`);
  });

  it("the warning is NOT repeated every shift — and does not swallow the brother in the same business", () => {
    const loss = avisoDoEspelhoRecusado({
      motivo: "perda_sem_motivo",
      detalhe: "d",
      etapaDeDestino: STAGE,
    });
    const scope = avisoDoEspelhoRecusado({
      motivo: "fora_do_escopo",
      detalhe: "d",
      etapaDeDestino: STAGE,
    });
    const incident = avisoDoEspelhoRecusado({
      motivo: "crm_unavailable",
      detalhe: "d",
      etapaDeDestino: STAGE,
    });

    expect(loss!.dedupe).toBe("kind_ref_e_titulo");
    expect(scope!.dedupe).toBe("kind_ref_e_titulo");
    expect(incident!.dedupe).toBe("kind_ref_e_titulo");


    expect(loss!.title).not.toBe(scope!.title);
  });

  it("and it is NOT the incident notice — nothing broke, there is nothing to reconcile", () => {
    const notice = avisoDoEspelhoRecusado({
      motivo: "perda_sem_motivo",
      detalhe: "a etapa de destino fecha o negócio como perdido",
      etapaDeDestino: STAGE,
    });

    expect(notice!.body).not.toContain("Reconcilie");
    expect(notice!.title).not.toContain("Espelho de stage no CRM falhou");
    expect(notice!.title).not.toContain("inconsistente");
  });

  it("tells which stage of the FUNNEL the assistant wanted to take the business to", () => {
    const notice = avisoDoEspelhoRecusado({
      motivo: "perda_sem_motivo",
      detalhe: "…",
      etapaDeDestino: "lost",
      etapaDoFunil: "Cancelado pelo paciente",
    });
    expect(notice!.body).toContain("Cancelado pelo paciente");
    expect(notice!.body).not.toContain('"lost"');
  });
});

describe("the other refusals continue with their warning", () => {
  it("`fora_do_escopo` asks to release the funnel, does not give a reason", () => {
    const notice = avisoDoEspelhoRecusado({
      motivo: "fora_do_escopo",
      detalhe: "no pipeline enabled for this assistant",
      etapaDeDestino: STAGE,
    });

    expect(notice!.title).toContain("The assistant tried to organize a deal from a pipeline that isn't its own");
    expect(notice!.body).toContain("no pipeline enabled for this assistant");
    expect(notice!.body).not.toContain("informe o motivo");
    expect(notice!.body).not.toContain("Reconcilie");
  });

  it("real incident remains an incident", () => {


    const notice = avisoDoEspelhoRecusado({
      motivo: "crm_unavailable",
      detalhe: "o banco do CRM não respondeu",
      etapaDeDestino: STAGE,
    });

    expect(notice!.title).toContain("Espelho de stage no CRM falhou");
    expect(notice!.body).toContain("Reconcile the stage in the CRM manually.");
  });

  it("warn-only does not produce any items in Central", () => {
    for (const reason of ["not_configured", "human_conflict"] as const) {
      expect(
        avisoDoEspelhoRecusado({ motivo: reason, detalhe: "…", etapaDeDestino: STAGE }),
        `esperava warn-only para ${reason}`,
      ).toBeNull();
    }
  });
});

describe("open the notice in the Center", () => {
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

  it("loss without reason records ONE warning, with the guard by kind + ref + title turned on", async () => {
    const { db, chamadas: calls } = databaseThatRecords();

    await abreAvisoDoEspelhoRecusado(db, "org-1", {
      negocioId: "negocio-1",
      motivo: "perda_sem_motivo",
      detalhe: "d",
      etapaDeDestino: STAGE,
    });

    expect(calls).toHaveLength(1);
    const { sql, params } = calls[0]!;
    expect(sql).toContain("where not exists");
    const titulo = avisoDoEspelhoRecusado({
      motivo: "perda_sem_motivo",
      detalhe: "d",
      etapaDeDestino: STAGE,
    })!.title;


    expect(params.slice(0, 2)).toEqual(["org-1", "other"]);
    expect(params[3]).toBe(titulo);
    expect(params.slice(5)).toEqual(["lead", "negocio-1", true, true]);
  });

  it("warn-only does not reach the bank", async () => {
    const { db, chamadas: calls } = databaseThatRecords();

    await abreAvisoDoEspelhoRecusado(db, "org-1", {
      negocioId: "negocio-1",
      motivo: "human_conflict",
      detalhe: "d",
      etapaDeDestino: STAGE,
    });

    expect(calls).toEqual([]);
  });

  it("the agent shift opens the notice by THIS function, not with a handwritten insert", () => {
    const source = readFileSync(
      join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
      "utf8",
    );
    const i = source.indexOf("update_lead_state: tool({");
    const j = source.indexOf("// F3-11:", i);
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
    const branch = source.slice(i, j);
    expect(branch).toMatch(/if \(!mirror\.ok\) \{[\s\S]*await abreAvisoDoEspelhoRecusado\(pool, tenantId, \{/);
    expect(branch).not.toMatch(/insertInboxItem\(/);
  });
});
