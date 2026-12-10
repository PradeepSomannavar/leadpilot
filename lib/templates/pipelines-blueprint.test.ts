import { describe, expect, it } from "vitest";

import {
  BLUEPRINT_FORMAT,
  BLUEPRINT_ITEM_CAP,
  BLUEPRINT_VERSION,
  quickReplyBlueprint,
} from "@/lib/templates/blueprint";
import {
  PIPELINES_TYPE,
  pipelineBlueprint,
  isPipelineAlreadyApplied,
  readPipelineBlueprint,
  copyName,
  pipelineFileName,
  type ExportableStage,
  type ExportablePipeline,
} from "@/lib/templates/pipelines-blueprint";

const PIPELINE = "c7d40000-0000-4000-8000-0000000000f1";
const OTHER_PIPELINE = "c7d40000-0000-4000-8000-0000000000f2";

const PIPELINES: ExportablePipeline[] = [
  { id: PIPELINE, name: "Clínica", description: "Entrada da recepção" },
  { id: OTHER_PIPELINE, name: "Follow-up", description: null },
];

const STAGES: ExportableStage[] = [
  { pipeline_id: PIPELINE, name: "In progress", color: "#00aa88", is_won: false, is_lost: false },
  { pipeline_id: PIPELINE, name: "New", color: null, is_won: false, is_lost: false },
  { pipeline_id: PIPELINE, name: "Won", color: "#22c55e", is_won: true, is_lost: false },
  { pipeline_id: PIPELINE, name: "Lost", color: null, is_won: false, is_lost: true },
  { pipeline_id: OTHER_PIPELINE, name: "Waiting", color: null, is_won: false, is_lost: false },
];

function outboundAndReturn(raw: unknown): unknown {
  return JSON.parse(JSON.stringify(raw));
}

describe("Pipeline blueprint", () => {
  it("Builds the SAME envelope with its own type and stages in read order", () => {
    const file = pipelineBlueprint(PIPELINES, STAGES, new Date("2026-11-08T12:00:00.000Z"));

    expect(file.formato).toBe(BLUEPRINT_FORMAT);
    expect(file.versao).toBe(BLUEPRINT_VERSION);
    expect(file.tipo).toBe(PIPELINES_TYPE);
    expect(file.gerado_em).toBe("2026-11-08T12:00:00.000Z");

    expect(file.itens.map((item) => item.nome)).toEqual(["Clínica", "Follow-up"]);
    expect(file.itens[0]!.descricao).toBe("Entrada da recepção");
    expect(file.itens[0]!.etapas.map((stage) => stage.nome)).toEqual([
      "In progress",
      "New",
      "Won",
      "Lost",
    ]);
    expect(file.itens[1]!.descricao).toBeNull();
    expect(file.itens[1]!.etapas.map((stageLocal) => stageLocal.nome)).toEqual(["Waiting"]);
  });

  it("Leaks no IDs, slugs or numeric positions", () => {
    const fileLocal = pipelineBlueprint(PIPELINES, STAGES);

    expect(Object.keys(fileLocal.itens[0]!).sort()).toEqual(["descricao", "etapas", "nome"]);
    expect(Object.keys(fileLocal.itens[0]!.etapas[0]!).sort()).toEqual([
      "cor",
      "is_lost",
      "is_won",
      "nome",
    ]);
  });
});

describe("Read pipeline blueprint", () => {
  it("Round trip: exported data imports in identical order", () => {
    const fileLocal2 = outboundAndReturn(pipelineBlueprint(PIPELINES, STAGES));

    const read = readPipelineBlueprint(fileLocal2);

    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.itens.map((item) => item.nome)).toEqual(["Clínica", "Follow-up"]);
    expect(read.itens[0]!.etapas.map((stageLocal2) => stageLocal2.nome)).toEqual([
      "In progress",
      "New",
      "Won",
      "Lost",
    ]);
    expect(read.itens[0]!.etapas[2]).toEqual({
      nome: "Won",
      cor: "#22c55e",
      is_won: true,
      is_lost: false,
    });
  });

  it("QUICK REPLIES files reject by type instead of being applied", () => {
    const ofResponses = outboundAndReturn(
      quickReplyBlueprint([{ title: "Boas-vindas", body: "Olá", shortcut: null }])
        .blueprint,
    );

    const readLocal = readPipelineBlueprint(ofResponses);

    expect(readLocal).toEqual({ ok: false, motivo: "tipo" });
  });

  it("Wrong format/version and nonobject bodies reject with correct reasons", () => {
    const fileLocal3 = outboundAndReturn(pipelineBlueprint(PIPELINES, STAGES)) as Record<string, unknown>;

    expect(readPipelineBlueprint({ ...fileLocal3, formato: "outra-coisa" })).toEqual({
      ok: false,
      motivo: "formato",
    });
    expect(readPipelineBlueprint({ ...fileLocal3, versao: 2 })).toEqual({ ok: false, motivo: "versao" });
    expect(readPipelineBlueprint(null)).toEqual({ ok: false, motivo: "formato" });
    expect(readPipelineBlueprint({ itens: [] })).toEqual({ ok: false, motivo: "formato" });
  });

  it("Rejects pipelines without stages to prevent dead boards", () => {
    const readLocal2 = readPipelineBlueprint({
      formato: BLUEPRINT_FORMAT,
      versao: BLUEPRINT_VERSION,
      tipo: PIPELINES_TYPE,
      gerado_em: "2026-11-08T12:00:00.000Z",
      itens: [{ nome: "Vazio", etapas: [] }],
    });

    expect(readLocal2.ok).toBe(false);
    if (readLocal2.ok) return;
    expect(readLocal2.motivo).toBe("itens");
  });

  it("Rejects stages marked both won/lost and multiple won stages", () => {
    const base = {
      formato: BLUEPRINT_FORMAT,
      versao: BLUEPRINT_VERSION,
      tipo: PIPELINES_TYPE,
      gerado_em: "2026-11-08T12:00:00.000Z",
    };

    const both = readBlueprintOfPipelineWith(base, [
      { nome: "Closed", is_won: true, is_lost: true },
    ]);
    expect(both.ok).toBe(false);

    const twoWon = readBlueprintOfPipelineWith(base, [
      { nome: "Ganho 1", is_won: true },
      { nome: "Ganho 2", is_won: true },
    ]);
    expect(twoWon.ok).toBe(false);
    if (twoWon.ok) return;
    expect(twoWon.motivo).toBe("itens");
    expect(JSON.stringify(twoWon.detalhes)).toContain("The pipeline has more than one won stage.");
  });

  it("Rejects empty and oversized lists with itens reason", () => {
    const base = {
      formato: BLUEPRINT_FORMAT,
      versao: BLUEPRINT_VERSION,
      tipo: PIPELINES_TYPE,
      gerado_em: "2026-11-08T12:00:00.000Z",
    };
    const pipeline = (i: number) => ({
      nome: `Funil ${i}`,
      etapas: [{ nome: "New" }],
    });

    expect(readPipelineBlueprint({ ...base, itens: [] }).ok).toBe(false);

    const aboveOfLimit = readPipelineBlueprint({
      ...base,
      itens: Array.from({ length: BLUEPRINT_ITEM_CAP + 1 }, (_, i) => pipeline(i)),
    });
    expect(aboveOfLimit.ok).toBe(false);
    if (aboveOfLimit.ok) return;
    expect(aboveOfLimit.motivo).toBe("itens");
  });
});

function readBlueprintOfPipelineWith(
  base: Record<string, unknown>,
  stages: Array<Record<string, unknown>>,
) {
  return readPipelineBlueprint({
    ...base,
    itens: [{ nome: "Clínica", etapas: stages.map((stageLocal3) => ({ cor: null, ...stageLocal3 })) }],
  });
}

describe("Copy name — import never overwrites", () => {
  it("Available names remain unchanged", () => {
    expect(copyName("Clínica", [])).toBe("Clínica");
    expect(copyName("Clínica", ["Follow-up"])).toBe("Clínica");
  });

  it("Occupied names gain a suffix; occupied suffixes gain a number", () => {
    expect(copyName("Clínica", ["Clínica"])).toBe("Clínica (importado)");
    expect(copyName("Clínica", ["Clínica", "Clínica (importado)"])).toBe(
      "Clínica (importado 2)",
    );
  });

  it("Uses the SAME pipeline rules ignoring case, accents and spaces", () => {
    expect(copyName("clinica", ["Clínica"])).toBe("clinica (importado)");
    expect(copyName("  Clínica  ", ["clinica"])).toBe("Clínica (importado)");
  });

  it("Respects the POST 80-character cap without trailing spaces before suffixes", () => {
    const long = "F".repeat(80);
    const copy = copyName(long, [long]);

    expect(copy.length).toBeLessThanOrEqual(80);
    expect(copy.endsWith("(importado)")).toBe(true);
    expect(copy).not.toContain("  (importado)");
  });
});

describe("Pipeline already applied — reapplying never duplicates", () => {
  const stagesLocal = [
    { nome: "Novo", cor: "#22C55E", is_won: false, is_lost: false },
    { nome: "Won", cor: null, is_won: true, is_lost: false },
  ];
  const item = { nome: "Clínica", descricao: null, etapas: stagesLocal };

  it("Same name and stages count as applied using screen name/color rules", () => {
    const inDestination = [
      { nome: "novo", cor: "#22c55e", is_won: false, is_lost: false },
      { nome: "Won", cor: null, is_won: true, is_lost: false },
    ];
    expect(isPipelineAlreadyApplied(item, [{ name: "clinica", is_archived: false, etapas: inDestination }])).toBe(
      true,
    );
  });

  it("An imported-N copy from an earlier import also counts", () => {
    const other = [{ nome: "Recepção", cor: null, is_won: false, is_lost: false }];
    expect(
      isPipelineAlreadyApplied(item, [
        { name: "Clínica", is_archived: false, etapas: other },
        { name: "Clínica (importado)", is_archived: false, etapas: other },
        { name: "Clínica (importado 2)", is_archived: false, etapas: stagesLocal },
      ]),
    ).toBe(true);
  });

  it("Different stages/order or an archived pipeline do not count as applied", () => {
    expect(
      isPipelineAlreadyApplied(item, [
        { name: "Clínica", is_archived: false, etapas: [stagesLocal[0]!, { ...stagesLocal[1]!, nome: "Closed" }] },
      ]),
    ).toBe(false);
    expect(
      isPipelineAlreadyApplied(item, [{ name: "Clínica", is_archived: false, etapas: [...stagesLocal].reverse() }]),
    ).toBe(false);
    expect(isPipelineAlreadyApplied(item, [{ name: "Clínica", is_archived: true, etapas: stagesLocal }])).toBe(false);
    expect(isPipelineAlreadyApplied(item, [])).toBe(false);
  });
});

describe("Pipeline export filename", () => {
  it("Uses funis-AAAA-MM-DD.json like quick-reply exports", () => {
    expect(pipelineFileName(new Date("2026-11-08T12:00:00.000Z"))).toBe(
      "funis-2026-11-08.json",
    );
  });
});
