import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  montarUsoDeCapacidades,
  resumirUso,
  type CapacidadeConhecida,
  type LinhaDeUso,
} from "@/lib/ai/agents/uso-de-capacidades";
import { COBERTA_PELA_NATIVA } from "@/lib/mcp/tools/ferramentas-do-harness";

const CATALOG: ReadonlyArray<CapacidadeConhecida> = [
  { name: "crm_ler", rotulo: "Read the conversation", o_que_toca: "Support", risco: "seguro" },
  { name: "crm_mover", rotulo: "Move to a stage", o_que_toca: "Pipeline", risco: "atencao" },
  { name: "crm_enviar", rotulo: "Send message", o_que_toca: "Support", risco: "critico" },
  { name: "crm_pedir_ajuda", rotulo: "Ask a human for help", o_que_toca: "Support", risco: "atencao" },
];

function use(p: Partial<LinhaDeUso> & { tool_name: string }): LinhaDeUso {
  return {
    total: 0,
    falhas: 0,
    em_teste: 0,
    ultima_vez: "2026-08-01T10:00:00.000Z",
    ...p,
  };
}

const NOW = Date.parse("2026-08-05T12:00:00.000Z");

const CONFIG_OLD = "2026-05-01T12:00:00.000Z";

function build(connected: string[], rows: LinhaDeUso[], windowInDays = 30) {
  return montarUsoDeCapacidades({
    ligadas: connected,
    catalogo: CATALOG,
    linhas: rows,
    janelaEmDias: windowInDays,
    configuradaEm: CONFIG_OLD,
    agora: NOW,
  });
}

describe("the sign of each capacity", () => {
  it("turned on and without any use is 'never used', and the recommendation says the window", () => {
    const [row] = build(["crm_ler"], [], 45);
    expect(row!.sinal).toBe("nunca_usada");
    expect(row!.recomendacao).toContain("in the last 45 days");
    expect(row!.ligada).toBe(true);
  });

  it("used without being connected appears — disappearing from the screen would hide real use", () => {
    const [row] = build([], [use({ tool_name: "crm_pedir_ajuda", total: 3 })]);
    expect(row!.sinal).toBe("fora_da_configuracao");
    expect(row!.ligada).toBe(false);
    expect(row!.total).toBe(3);
  });

  it("every attempt failing is 'just failure'", () => {
    const [row] = build(["crm_mover"], [use({ tool_name: "crm_mover", total: 4, falhas: 4 })]);
    expect(row!.sinal).toBe("so_falha");
    expect(row!.recomendacao).toContain("4");
  });

  it("failing part is 'failing', with the number of both ends", () => {
    const [row] = build(["crm_mover"], [use({ tool_name: "crm_mover", total: 10, falhas: 3 })]);
    expect(row!.sinal).toBe("falhando");
    expect(row!.recomendacao).toContain("3 of 10");
  });

  it("used only in test runs does not count as working in production", () => {
    const [row] = build(
      ["crm_ler"],
      [use({ tool_name: "crm_ler", total: 4, em_teste: 4 })],
    );
    expect(row!.sinal).toBe("so_em_teste");
  });

  it("used truly and without fail is 'healthy'", () => {
    const [row] = build(
      ["crm_ler"],
      [use({ tool_name: "crm_ler", total: 9, em_teste: 2 })],
    );
    expect(row!.sinal).toBe("saudavel");
    expect(row!.recomendacao).toContain("uses, no failures (2 in tests).");
  });
});

describe("precedence — when more than one condition is valid at the same time", () => {
  it("failure wins 'only in testing': the owner needs to know what broke, not where", () => {
    const [row] = build(
      ["crm_mover"],
      [use({ tool_name: "crm_mover", total: 3, falhas: 3, em_teste: 3 })],
    );
    expect(row!.sinal).toBe("so_falha");
  });

  it("failure wins 'used without being connected'", () => {
    const [row] = build(
      [],
      [use({ tool_name: "crm_pedir_ajuda", total: 5, falhas: 2 })],
    );
    expect(row!.sinal).toBe("falhando");

    expect(row!.ligada).toBe(false);
  });

  it("'used without being turned on' wins 'only in test'", () => {
    const [row] = build(
      [],
      [use({ tool_name: "crm_pedir_ajuda", total: 2, em_teste: 2 })],
    );
    expect(row!.sinal).toBe("fora_da_configuracao");
  });
});

describe("what goes on the list and in what order", () => {
  it("lists connected and used ones, and nothing more", () => {
    const rows = build(["crm_ler"], [use({ tool_name: "crm_pedir_ajuda", total: 1 })]);
    expect(rows.map((l) => l.name).sort()).toEqual(["crm_ler", "crm_pedir_ajuda"]);


  });

  it("what calls for action comes before what is okay", () => {
    const rows = build(
      ["crm_ler", "crm_mover", "crm_enviar", "crm_pedir_ajuda"],
      [
        use({ tool_name: "crm_ler", total: 20 }),
        use({ tool_name: "crm_mover", total: 5, falhas: 5 }),
        use({ tool_name: "crm_pedir_ajuda", total: 8, falhas: 1 }),
      ],
    );
    expect(rows.map((l) => l.sinal)).toEqual([
      "so_falha",
      "falhando",
      "nunca_usada",
      "saudavel",
    ]);
  });

  it("capacity that came out of the catalog keeps the line, with the id in place of the label", () => {
    const [row] = build(["crm_capacidade_extinta"], []);
    expect(row!.rotulo).toBe("crm_capacidade_extinta");
    expect(row!.o_que_toca).toContain("Capability removed from the system");
  });
});

describe("the top summary", () => {
  it("adds up uses and failures and counts how many require a decision", () => {
    const rows = build(
      ["crm_ler", "crm_mover", "crm_enviar"],
      [
        use({ tool_name: "crm_ler", total: 10 }),
        use({ tool_name: "crm_mover", total: 4, falhas: 4 }),
      ],
    );

    expect(resumirUso(rows)).toEqual({
      usos: 14,
      falhas: 4,
      precisam_de_atencao: 2,
    });
  });

  it("everything healthy doesn't invent pending issues", () => {
    const rows = build(["crm_ler"], [use({ tool_name: "crm_ler", total: 3 })]);
    expect(resumirUso(rows).precisam_de_atencao).toBe(0);
  });
});

describe("newly made configuration does not ask for any decision", () => {
  it("turned on 2 minutes ago DOES NOT tell you to turn it off", () => {
    const [row] = montarUsoDeCapacidades({
      ligadas: ["crm_ler"],
      catalogo: CATALOG,
      linhas: [],
      janelaEmDias: 30,
      configuradaEm: new Date(NOW - 2 * 60_000).toISOString(),
      agora: NOW,
    });
    expect(row!.sinal).toBe("recem_ligada");
    expect(row!.recomendacao).not.toMatch(/considere desligar/);
    expect(resumirUso([row!]).precisam_de_atencao).toBe(0);
  });

  it("After the window, the same capacity becomes a charge", () => {
    const [row] = montarUsoDeCapacidades({
      ligadas: ["crm_ler"],
      catalogo: CATALOG,
      linhas: [],
      janelaEmDias: 30,
      configuradaEm: new Date(NOW - 31 * 86_400_000).toISOString(),
      agora: NOW,
    });
    expect(row!.sinal).toBe("nunca_usada");
    expect(row!.recomendacao).toMatch(/It takes up one of the slots and competes with the others when the agent chooses what to do — consider turning it off\./);
    expect(resumirUso([row!]).precisam_de_atencao).toBe(1);
  });

  it("without knowing when it was configured, keeps charging (does not make excuses)", () => {
    const [row] = montarUsoDeCapacidades({
      ligadas: ["crm_ler"],
      catalogo: CATALOG,
      linhas: [],
      janelaEmDias: 30,
      configuradaEm: null,
      agora: NOW,
    });
    expect(row!.sinal).toBe("nunca_usada");
  });

  it("newly connected does not run over failure: whoever broke it remains first", () => {
    const rows = montarUsoDeCapacidades({
      ligadas: ["crm_ler", "crm_mover"],
      catalogo: CATALOG,
      linhas: [use({ tool_name: "crm_mover", total: 2, falhas: 2 })],
      janelaEmDias: 30,
      configuradaEm: new Date(NOW - 60_000).toISOString(),
      agora: NOW,
    });
    expect(rows.map((l) => l.sinal)).toEqual(["so_falha", "recem_ligada"]);
  });
});

describe("capacity that the internal tool covers in service", () => {
  const CATALOG_WITH_COBERTA: ReadonlyArray<CapacidadeConhecida> = [
    ...CATALOG,
    { name: "crm_search_knowledge", rotulo: "Consultar o acervo", o_que_toca: "Support", risco: "seguro" },
    { name: "crm_schedule_followup", rotulo: "Agendar retorno", o_que_toca: "Support", risco: "atencao" },
    { name: "crm_list_tags", rotulo: "Ver etiquetas", o_que_toca: "Pipeline", risco: "seguro" },
  ];
  const buildWithCoberta = (rows: LinhaDeUso[]) =>
    montarUsoDeCapacidades({
      ligadas: ["crm_search_knowledge", "crm_schedule_followup", "crm_list_tags"],
      catalogo: CATALOG_WITH_COBERTA,
      linhas: rows,
      janelaEmDias: 30,
      configuradaEm: new Date(NOW - 60 * 86_400_000).toISOString(),
      agora: NOW,
    });

  it("⭐ the line continues, and the recommendation tells the truth instead of telling people to hang up", () => {
    const row = buildWithCoberta([]).find((l) => l.name === "crm_search_knowledge");
    expect(row).toBeDefined();
    expect(row!.sinal).toBe("nunca_usada");
    expect(row!.recomendacao).toContain("isn't included in this count");
    expect(row!.recomendacao).not.toMatch(/considere desligar/);
  });

  it("⭐ neither of them promises that turning it on or off does not change the service", () => {
    for (const name of ["crm_search_knowledge", "crm_schedule_followup"]) {
      const r = buildWithCoberta([]).find((l) => l.name === name)!.recomendacao;
      expect(r, name).toContain("isn't included in this count");
      expect(r, name).not.toMatch(/doesn't change/i);
    }
  });

  it("⭐ the return one tells you what keeping it on gives the internal tool", () => {
    const r = buildWithCoberta([]).find((l) => l.name === "crm_schedule_followup")!.recomendacao;
    expect(r).toContain("Keeping this one on is what lets the built-in tool choose which of the customer's deals the follow-up is recorded on, and remind the agent that a follow-up is not a booked appointment.");
    expect(r).toContain("Keeping this one on is what lets the built-in tool choose which of the customer's deals the follow-up is recorded on, and remind the agent that a follow-up is not a booked appointment.");
  });


  it("control: the one that is not covered keeps the 'consider disconnecting'", () => {
    const row = buildWithCoberta([]).find((l) => l.name === "crm_list_tags");
    expect(row!.recomendacao).toMatch(/It takes up one of the slots and competes with the others when the agent chooses what to do — consider turning it off\./);
  });

  it("with registered use, the cover is 'healthy' like any other", () => {
    const row = buildWithCoberta([use({ tool_name: "crm_search_knowledge", total: 1 })]).find(
      (l) => l.name === "crm_search_knowledge",
    );
    expect(row!.sinal).toBe("saudavel");
  });
});
