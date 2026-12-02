import { describe, expect, it } from "vitest";

import {
  calcularConversao,
  calcularDiasAteFechar,
  calcularOrigem,
  montarRelatorioDeFunil,
  temNaN,
  type AtividadeDeEtapa,
  type EtapaReferencia,
  type Janela,
  type LeadDaJanela,
  type LinhaDeConversao,
  type RelatorioDeFunil,
} from "./funil";

const WINDOW: Janela = { from: "2026-09-01T00:00:00.000Z", to: "2026-10-01T00:00:00.000Z" };

const STAGES: EtapaReferencia[] = [
  { id: "A", nome: "Contact", pipeline_id: "f1", posicao: 1 },
  { id: "B", nome: "Proposal", pipeline_id: "f1", posicao: 2 },
  { id: "C", nome: "Fechamento", pipeline_id: "f1", posicao: 3 },
];

const PIPELINES = [{ id: "f1", nome: "Sales", posicao: 1 }];

function lead(partial: Partial<LeadDaJanela> & { id: string }): LeadDaJanela {
  return {
    pipeline_id: "f1",
    stage_id: "A",
    status: "open",
    source: "manual",
    value_cents: null,
    currency: null,
    created_at: "2026-09-10T12:00:00.000Z",
    closed_at: null,
    ...partial,
  };
}

function handoff(leadId: string, from: string, to: string, when: string): AtividadeDeEtapa {
  return { lead_id: leadId, de: from, para: to, quando: when };
}


function row(report: RelatorioDeFunil, id: string): LinhaDeConversao {
  const found = report.conversao.etapas.find((l) => l.etapa.id === id);
  if (!found) throw new Error(`etapa ${id} fora do relatório`);
  return found;
}

describe("conversãthe by etapa (#1750)", () => {
  it("três that passaram the→B and the that parou in the dãthe 75%, with the amostra junto", () => {
    const report = montarRelatorioDeFunil({
      janela: WINDOW,
      etapas: STAGES,
      funis: PIPELINES,
      leads: [
        lead({ id: "l1", stage_id: "B" }),
        lead({ id: "l2", stage_id: "B" }),
        lead({ id: "l3", stage_id: "B" }),
        lead({ id: "l4", stage_id: "A" }),
      ],
      atividades: [
        handoff("l1", "A", "B", "2026-09-12T10:00:00.000Z"),
        handoff("l2", "A", "B", "2026-09-13T10:00:00.000Z"),
        handoff("l3", "A", "B", "2026-09-14T10:00:00.000Z"),
      ],
    });

    const a = row(report, "A");
    expect(a.entraram).toBe(4);
    expect(a.passaram).toBe(3);
    expect(a.amostra).toBe(4);
    expect(a.taxa).toBe(0.75);

    expect(a.taxa).not.toBeNull();
    expect(temNaN(report)).toBe(false);
  });

  it("etapa without amostra returns taxa nula, NEVER 0 and NEVER NaN", () => {
    const report = montarRelatorioDeFunil({
      janela: WINDOW,
      etapas: STAGES,
      funis: PIPELINES,
      leads: [],
      atividades: [],
    });
    expect(report.conversao.etapas).toEqual([]);
    expect(report.vazio).not.toBeNull();
    expect(report.vazio?.motivo).toContain("This is 'no data', not 'zero conversion' — the rate stays null until a sample arrives.");
    expect(report.dias_ate_fechar.mediana).toBeNull();
    expect(report.origem.linhas).toEqual([]);
    expect(temNaN(report)).toBe(false);
  });

  it("quem já estava in the etapa before of the janela leaves in saídas_sem_entrada and NÃthe infla the taxa", () => {
    const report = montarRelatorioDeFunil({
      janela: WINDOW,
      etapas: STAGES,
      funis: PIPELINES,

      leads: [lead({ id: "l1", created_at: "2026-08-01T00:00:00.000Z", stage_id: "B" })],
      atividades: [handoff("l1", "A", "B", "2026-09-12T10:00:00.000Z")],
    });

    const a = row(report, "A");
    expect(a.entraram).toBe(0);
    expect(a.passaram).toBe(0);
    expect(a.taxa).toBeNull();
    expect(a.saidas_sem_entrada_na_janela).toBe(1);
    // Invariante: passaram ⊆ entraram — a taxa nunca passa de 100%.
    for (const l of report.conversao.etapas) {
      expect(l.passaram).toBeLessThanOrEqual(l.entraram);
    }
  });

  it("salto of etapa vira desvio and nãthe passes by the taxa of the seguinte", () => {
    const report = montarRelatorioDeFunil({
      janela: WINDOW,
      etapas: STAGES,
      funis: PIPELINES,
      leads: [lead({ id: "l1", stage_id: "C" })],
      atividades: [handoff("l1", "A", "C", "2026-09-12T10:00:00.000Z")],
    });
    const a = row(report, "A");
    expect(a.entraram).toBe(1);
    expect(a.passaram).toBe(0);
    expect(a.taxa).toBe(0);
    expect(a.desvios).toBe(1);

    const c = row(report, "C");
    expect(c.proxima).toBeNull();
    expect(c.taxa).toBeNull();
  });

  it("só publica funis with vida in the janela and ordena etapa by posiçãthe", () => {
    const withOtherPipeline: EtapaReferencia[] = [
      ...STAGES,
      { id: "X", nome: "Outro funil", pipeline_id: "f2", posicao: 1 },
    ];
    const report = montarRelatorioDeFunil({
      janela: WINDOW,
      etapas: withOtherPipeline,
      funis: [...PIPELINES, { id: "f2", nome: "Parcerias", posicao: 2 }],
      leads: [lead({ id: "l1", stage_id: "A" })],
      atividades: [],
    });
    expect(report.conversao.etapas.map((l) => l.etapa.id)).toEqual(["A", "B", "C"]);
    expect(report.conversao.etapas[0]?.funil).toBe("Sales");
    expect(report.conversao.etapas[0]?.proxima?.id).toBe("B");
    expect(temNaN(report)).toBe(false);
  });
});

describe("days até fechar (#1750)", () => {
  it("the mediana ignora abertos and perdidos and diz that é mediana", () => {
    const leads = [
      lead({ id: "g1", status: "won", created_at: "2026-09-01T00:00:00.000Z", closed_at: "2026-09-03T00:00:00.000Z" }),
      lead({ id: "g2", status: "won", created_at: "2026-09-01T00:00:00.000Z", closed_at: "2026-09-05T00:00:00.000Z" }),

      lead({ id: "p1", status: "lost", created_at: "2026-06-01T00:00:00.000Z", closed_at: "2026-09-10T00:00:00.000Z" }),
      lead({ id: "a1", status: "open", created_at: "2026-06-01T00:00:00.000Z", closed_at: null }),
    ];
    const days = calcularDiasAteFechar(leads, WINDOW, PIPELINES);

    expect(days.medida).toBe("mediana");
    expect(days.amostra).toBe(2);
    expect(days.mediana).toBe(3);
    expect(days.p25).toBe(2.5);
    expect(days.p75).toBe(3.5);
    expect(days.por_funil).toEqual([
      { pipeline_id: "f1", funil: "Sales", mediana: 3, p25: 2.5, p75: 3.5, amostra: 2 },
    ]);
    expect(days.exclui).toContain("open and lost ones are left out.");
    expect(temNaN(days)).toBe(false);
  });

  it("ganhos fora of the janela and datas corrompidas nãthe entram (and sãthe contados)", () => {
    const leads = [
      lead({ id: "g1", status: "won", created_at: "2026-09-01T00:00:00.000Z", closed_at: "2026-11-09T00:00:00.000Z" }),
      lead({ id: "g2", status: "won", created_at: "2026-09-10T00:00:00.000Z", closed_at: "2026-09-09T00:00:00.000Z" }),
    ];
    const days = calcularDiasAteFechar(leads, WINDOW, PIPELINES);
    expect(days.amostra).toBe(0);
    expect(days.ignorados).toBe(1);
    expect(days.mediana).toBeNull();
    expect(temNaN(days)).toBe(false);
  });

  it("ganho único returns the própria duraçãthe how mediana", () => {
    const days = calcularDiasAteFechar(
      [
        lead({
          id: "g1",
          status: "won",
          created_at: "2026-09-01T00:00:00.000Z",
          closed_at: "2026-09-08T00:00:00.000Z",
        }),
      ],
      WINDOW,
      PIPELINES,
    );
    expect(days.mediana).toBe(7);
    expect(days.p25).toBe(7);
    expect(days.p75).toBe(7);
    expect(days.amostra).toBe(1);
  });
});

describe("ganho × perda by origem (#1750)", () => {
  it("soma valor by MOEDA and NEVER publica total geral", () => {
    const report = montarRelatorioDeFunil({
      janela: WINDOW,
      etapas: STAGES,
      funis: PIPELINES,
      leads: [
        lead({ id: "g1", status: "won", source: "instagram", value_cents: 120_00, currency: "BRL", closed_at: "2026-09-12T00:00:00.000Z" }),
        lead({ id: "g2", status: "won", source: "instagram", value_cents: 90_00, currency: "USD", closed_at: "2026-09-13T00:00:00.000Z" }),
        lead({ id: "g3", status: "won", source: "instagram", value_cents: 40_00, currency: null, closed_at: "2026-09-14T00:00:00.000Z" }),
        lead({ id: "p1", status: "lost", source: "instagram", value_cents: 10_00, currency: "BRL", closed_at: "2026-09-15T00:00:00.000Z" }),
        lead({ id: "p2", status: "lost", source: "indicação", value_cents: 5_00, currency: "BRL", closed_at: "2026-09-16T00:00:00.000Z" }),
      ],
      atividades: [],
    });

    const instagram = report.origem.linhas.filter((l) => l.origem === "instagram");
    expect(instagram.map((l) => l.status)).toEqual(["won", "lost"]);
    expect(instagram[0]?.quantidade).toBe(3);
    expect(instagram[0]?.por_moeda).toEqual([
      { moeda: "BRL", quantidade: 1, valor_cents: 120_00 },
      { moeda: "USD", quantidade: 1, valor_cents: 90_00 },
      { moeda: "no currency", quantidade: 1, valor_cents: 40_00 },
    ]);

    expect(Object.keys(report.origem)).not.toContain("valor_total");
    expect(Object.keys(report)).not.toContain("valor_total");
    expect(report.origem.valor_por_moeda).toBe(true);
    expect(temNaN(report)).toBe(false);
  });

  it("the base é criados or encerrados in the janela — closed before dela stays of fora", () => {
    const rows = calcularOrigem(
      [
        lead({ id: "g1", status: "won", source: "site", closed_at: "2026-09-12T00:00:00.000Z" }),
        lead({ id: "g2", status: "won", source: "site", closed_at: "2026-07-12T00:00:00.000Z", created_at: "2026-07-01T00:00:00.000Z" }),
        lead({ id: "a1", status: "open", source: "site", created_at: "2026-09-20T00:00:00.000Z" }),
        lead({ id: "a2", status: "open", source: "site", created_at: "2026-05-01T00:00:00.000Z" }),
      ],
      WINDOW,
    );
    expect(
      rows.map((l) => ({ origem: l.origem, status: l.status, quantidade: l.quantidade })),
    ).toEqual([
      { origem: "site", status: "won", quantidade: 1 },
      { origem: "site", status: "open", quantidade: 1 },
    ]);
  });

  it("origem vazia vira rótulo honesto, nãthe row some", () => {
    const rows = calcularOrigem(
      [lead({ id: "g1", status: "won", source: "   ", closed_at: "2026-09-12T00:00:00.000Z" })],
      WINDOW,
    );
    expect(rows.map((l) => l.origem)).toEqual(["no source"]);
  });
});

describe("reconstruçãthe of the passagens (#1750)", () => {
  it("the etapa of nascimento vem of the `of` of the primeira passagem, nãthe of the etapa atual", () => {
    const conversion = calcularConversao(
      [
        handoff("l1", "A", "B", "2026-09-12T10:00:00.000Z"),
        handoff("l1", "B", "C", "2026-09-20T10:00:00.000Z"),
      ],
      [lead({ id: "l1", stage_id: "C" })],
      STAGES,
      WINDOW,
    );
    const a = conversion.etapas.find((l) => l.etapa.id === "A");
    const b = conversion.etapas.find((l) => l.etapa.id === "B");
    expect(a?.entraram).toBe(1);
    expect(a?.passaram).toBe(1);
    expect(a?.taxa).toBe(1);
    expect(b?.entraram).toBe(1);
    expect(b?.passaram).toBe(1);

    expect(conversion.amostra).toBe(3);
  });

  it("ordem of the atividades in the database nãthe muda the sequência", () => {
    const conversion = calcularConversao(
      [
        handoff("l1", "B", "C", "2026-09-20T10:00:00.000Z"),
        handoff("l1", "A", "B", "2026-09-12T10:00:00.000Z"),
      ],
      [lead({ id: "l1", stage_id: "C" })],
      STAGES,
      WINDOW,
    );
    const a = conversion.etapas.find((l) => l.etapa.id === "A");
    expect(a?.passaram).toBe(1);
    const b = conversion.etapas.find((l) => l.etapa.id === "B");

    expect(b?.entraram).toBe(1);
    expect(b?.passaram).toBe(1);
  });
});
