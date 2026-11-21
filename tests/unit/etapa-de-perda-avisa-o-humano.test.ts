import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  abreAvisoDoEspelhoRecusado,
  avisoDoEspelhoRecusado,
} from "@/lib/agent-engine/edge/crm/move-lead-stage";

const ETAPA = "Lost";

describe("a etapa de perda sem motivo vira AÇÃO para o humano, não incidente", () => {
  it("o aviso fala em negócio PERDIDO e em informar o motivo", () => {
    const aviso = avisoDoEspelhoRecusado({
      motivo: "perda_sem_motivo",
      detalhe: "a etapa de destino fecha o negócio como perdido",
      etapaDeDestino: ETAPA,
    });

    expect(aviso).not.toBeNull();
    expect(aviso!.title.toLowerCase()).toContain("deal as lost");
    expect(aviso!.title.toLowerCase()).toContain("reason");
    expect(aviso!.body).toContain("requires a reason");
  });

  it("a instrução leva à ação que PERGUNTA o motivo — não ao arrasto, que devolve o card", () => {
    const aviso = avisoDoEspelhoRecusado({
      motivo: "perda_sem_motivo",
      detalhe: "d",
      etapaDeDestino: ETAPA,
    });
    const ACAO = "Mark as lost";

    expect(aviso!.body).toContain(`"${ACAO}"`);
    expect(aviso!.body).not.toMatch(/mova o card/i);
    // O rótulo citado é CONTRATO com a tela: renomear o item do menu sem mexer
    // aqui deixaria a Central mandando clicar num botão que não existe.
    const menu = readFileSync(
      join(process.cwd(), "components/kanban/KanbanCardActions.tsx"),
      "utf8",
    );
    expect(menu).toContain(`t("${ACAO}")`);
  });

  it("o aviso NÃO se repete a cada turno — e não engole o irmão do mesmo negócio", () => {
    const perda = avisoDoEspelhoRecusado({
      motivo: "perda_sem_motivo",
      detalhe: "d",
      etapaDeDestino: ETAPA,
    });
    const escopo = avisoDoEspelhoRecusado({
      motivo: "fora_do_escopo",
      detalhe: "d",
      etapaDeDestino: ETAPA,
    });
    const incidente = avisoDoEspelhoRecusado({
      motivo: "crm_unavailable",
      detalhe: "d",
      etapaDeDestino: ETAPA,
    });

    expect(perda!.dedupe).toBe("kind_ref_e_titulo");
    expect(escopo!.dedupe).toBe("kind_ref_e_titulo");
    expect(incidente!.dedupe).toBe("kind_ref_e_titulo");
    // E os títulos são MESMO diferentes — se fossem iguais, o dedupe por título
    // engoliria um dos dois e este teste estaria medindo o nada.
    expect(perda!.title).not.toBe(escopo!.title);
  });

  it("e NÃO é o aviso de incidente — nada quebrou, não há o que reconciliar", () => {
    const aviso = avisoDoEspelhoRecusado({
      motivo: "perda_sem_motivo",
      detalhe: "a etapa de destino fecha o negócio como perdido",
      etapaDeDestino: ETAPA,
    });

    expect(aviso!.body).not.toContain("Reconcilie");
    expect(aviso!.title).not.toContain("Espelho de stage no CRM falhou");
    expect(aviso!.title).not.toContain("inconsistente");
  });

  it("diz para qual etapa do FUNIL o assistente quis levar o negócio", () => {
    const aviso = avisoDoEspelhoRecusado({
      motivo: "perda_sem_motivo",
      detalhe: "…",
      etapaDeDestino: "lost",
      etapaDoFunil: "Cancelado pelo paciente",
    });
    expect(aviso!.body).toContain("Cancelado pelo paciente");
    expect(aviso!.body).not.toContain('"lost"');
  });
});

describe("as outras recusas continuam com o aviso delas", () => {
  it("`fora_do_escopo` pede liberar o funil, não informar motivo", () => {
    const aviso = avisoDoEspelhoRecusado({
      motivo: "fora_do_escopo",
      detalhe: "no pipeline enabled for this assistant",
      etapaDeDestino: ETAPA,
    });

    expect(aviso!.title).toContain("The assistant tried to organize a deal from a pipeline that isn't its own");
    expect(aviso!.body).toContain("no pipeline enabled for this assistant");
    expect(aviso!.body).not.toContain("informe o motivo");
    expect(aviso!.body).not.toContain("Reconcilie");
  });

  it("incidente de verdade continua sendo incidente", () => {
    // A recusa de negócio não pode virar um jeito de calar o funil quebrado: o
    // banco fora do ar segue mandando reconciliar.
    const aviso = avisoDoEspelhoRecusado({
      motivo: "crm_unavailable",
      detalhe: "o banco do CRM não respondeu",
      etapaDeDestino: ETAPA,
    });

    expect(aviso!.title).toContain("Espelho de stage no CRM falhou");
    expect(aviso!.body).toContain("Reconcile the stage in the CRM manually.");
  });

  it("warn-only não produz item nenhum na Central", () => {
    for (const motivo of ["not_configured", "human_conflict"] as const) {
      expect(
        avisoDoEspelhoRecusado({ motivo, detalhe: "…", etapaDeDestino: ETAPA }),
        `esperava warn-only para ${motivo}`,
      ).toBeNull();
    }
  });
});

describe("abrir o aviso na Central", () => {
  function bancoQueRegistra() {
    const chamadas: Array<{ sql: string; params: unknown[] }> = [];
    const db = {
      query: async (sql: string, params: unknown[]) => {
        chamadas.push({ sql, params });
        return { rows: [] };
      },
    };
    return { db: db as never, chamadas };
  }

  it("a perda sem motivo grava UM aviso, com a guarda por kind + ref + título ligada", async () => {
    const { db, chamadas } = bancoQueRegistra();

    await abreAvisoDoEspelhoRecusado(db, "org-1", {
      negocioId: "negocio-1",
      motivo: "perda_sem_motivo",
      detalhe: "d",
      etapaDeDestino: ETAPA,
    });

    expect(chamadas).toHaveLength(1);
    const { sql, params } = chamadas[0]!;
    expect(sql).toContain("where not exists");
    const titulo = avisoDoEspelhoRecusado({
      motivo: "perda_sem_motivo",
      detalhe: "d",
      etapaDeDestino: ETAPA,
    })!.title;
    // Ordem dos parâmetros de `insertInboxItem`: org, kind, severity, title, body,
    // ref_kind, ref_id, "casa a ref?", "casa o título?".
    expect(params.slice(0, 2)).toEqual(["org-1", "other"]);
    expect(params[3]).toBe(titulo);
    expect(params.slice(5)).toEqual(["lead", "negocio-1", true, true]);
  });

  it("warn-only não chega ao banco", async () => {
    const { db, chamadas } = bancoQueRegistra();

    await abreAvisoDoEspelhoRecusado(db, "org-1", {
      negocioId: "negocio-1",
      motivo: "human_conflict",
      detalhe: "d",
      etapaDeDestino: ETAPA,
    });

    expect(chamadas).toEqual([]);
  });

  it("o turno do agente abre o aviso por ESTA função, e não com um insert escrito à mão", () => {
    const fonte = readFileSync(
      join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
      "utf8",
    );
    const i = fonte.indexOf("update_lead_state: tool({");
    const j = fonte.indexOf("// F3-11:", i);
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
    const ramo = fonte.slice(i, j);
    expect(ramo).toMatch(/if \(!mirror\.ok\) \{[\s\S]*await abreAvisoDoEspelhoRecusado\(pool, tenantId, \{/);
    expect(ramo).not.toMatch(/insertInboxItem\(/);
  });
});
