import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, expectTypeOf, it } from "vitest";

import type { Database } from "@/lib/database.types";
import { traduzir } from "@/lib/i18n/dicionario";
import {
  montaPayloadDoClone,
  recusaTrocaDeFunil,
  type EtapaDoFunil,
  type OrigemParaClonar,
} from "@/lib/leads/clonar-para-funil";
import {
  CAMPOS_COPIAVEIS,
  CAMPOS_PADRAO_DA_RETOMADA,
  CODIGO_REABERTURA_CRIA_NOVO,
  MODO_REABERTURA_PADRAO,
  RECUSA_REABERTURA_CRIA_NOVO,
  camposCopiadosNaRetomada,
  modoDeReabertura,
  recusaReabertura,
} from "@/lib/leads/reabertura";

const OPEN = { is_won: false, is_lost: false } as const;
const OF_GAIN = { is_won: true, is_lost: false } as const;

describe("Reopeningmode — the default is the behavior before the issue", () => {
  it("without settings, with null, with another value or with an empty object: same_registration", () => {
    for (const settings of [undefined, null, {}, { reabertura: null }, { reabertura: 42 }, { reabertura: { modo: "novo_negocio" } }]) {
      expect(modoDeReabertura(settings)).toBe(MODO_REABERTURA_PADRAO);
    }
    expect(MODO_REABERTURA_PADRAO).toBe("mesmo_registro");
  });

  it("only the declared string links the new rule", () => {
    expect(modoDeReabertura({ reabertura: "novo_negocio" })).toBe("novo_negocio");
    expect(modoDeReabertura({ reabertura: "NOVO_NEGOCIO" })).toBe("mesmo_registro");
  });
});

describe("refusalReopening — the three conditions ONLY together refuse", () => {
  it("new_business funnel + closed business + open stage ⇒ reopening_creates_new", () => {
    const refusal = recusaReabertura({
      modo: "novo_negocio",
      statusAtual: "lost",
      etapaDestino: OPEN,
    });
    expect(refusal).not.toBeNull();
    expect(refusal?.codigo).toBe(CODIGO_REABERTURA_CRIA_NOVO);
    expect(CODIGO_REABERTURA_CRIA_NOVO).toBe("reabertura_cria_novo");
  });

  it("same_registration (the default) does not reject anything — it is acceptance criterion 1", () => {
    expect(
      recusaReabertura({ modo: "mesmo_registro", statusAtual: "lost", etapaDestino: OPEN }),
    ).toBeNull();
    expect(
      recusaReabertura({ modo: MODO_REABERTURA_PADRAO, statusAtual: "won", etapaDestino: OPEN }),
    ).toBeNull();
  });

  it("OPEN business is never refused: moving what is already on the board is the usual", () => {
    for (const statusCurrent of ["open", undefined, null]) {
      expect(
        recusaReabertura({ modo: "novo_negocio", statusAtual: statusCurrent, etapaDestino: OPEN }),
      ).toBeNull();
    }
  });

  it("CLOSING step is not reopening: another outcome, with the trigger in command", () => {
    expect(
      recusaReabertura({ modo: "novo_negocio", statusAtual: "lost", etapaDestino: OF_GAIN }),
    ).toBeNull();
    expect(
      recusaReabertura({
        modo: "novo_negocio",
        statusAtual: "won",
        etapaDestino: { is_won: false, is_lost: true },
      }),
    ).toBeNull();
  });

});

describe("the fields that the resume copies", () => {
  it("without the key, it's the proposal floor: custom_fields and tags", () => {
    expect(camposCopiadosNaRetomada(undefined)).toEqual([...CAMPOS_PADRAO_DA_RETOMADA]);
    expect(camposCopiadosNaRetomada({})).toEqual(["custom_fields", "tags"]);
    expect(CAMPOS_PADRAO_DA_RETOMADA.every((c) => (CAMPOS_COPIAVEIS as readonly string[]).includes(c))).toBe(true);
  });

  it("the declared list is filtered by the whitelist — outside of it it does not become written", () => {
    expect(camposCopiadosNaRetomada({ reabertura_campos: ["tags", "value_cents", "external_id"] })).toEqual([
      "tags",
      "value_cents",
    ]);
  });

  it("empty list is the operator's choice (only the contact), not a reading error", () => {
    expect(camposCopiadosNaRetomada({ reabertura_campos: [] })).toEqual([]);
  });
});

describe("clone (P-01): closed, only enters a new_business funnel", () => {
  const otherPipeline = "99999999-9999-4999-8999-999999999999";
  const pipelineOfOrigin = "44444444-4444-4444-8444-444444444444";
  const stage: EtapaDoFunil = {
    id: "66666666-6666-4666-8666-666666666666",
    pipeline_id: otherPipeline,
    position: 1000,
    is_won: false,
    is_lost: false,
    is_archived: false,
  };
  const origin = (status: string): OrigemParaClonar => ({
    id: "33333333-3333-4333-8333-333333333333",
    pipeline_id: pipelineOfOrigin,
    status,
    title: "Consulta de avaliação",
    tags: ["quente"],
    custom_fields: { plano: "anual" },
  });

  it("without the mode, the refusal from before continues to be valid", () => {
    expect(recusaTrocaDeFunil(origin("lost"), otherPipeline)?.code).toBe("lead_not_open");
    expect(recusaTrocaDeFunil(origin("won"), otherPipeline, "mesmo_registro")?.code).toBe("lead_not_open");
  });

  it("novo_negocio opens the door — and even the funnel continues to be /move", () => {
    expect(recusaTrocaDeFunil(origin("lost"), otherPipeline, "novo_negocio")).toBeNull();
    expect(recusaTrocaDeFunil(origin("won"), otherPipeline, "novo_negocio")).toBeNull();
    expect(recusaTrocaDeFunil(origin("open"), pipelineOfOrigin, "novo_negocio")?.code).toBe(
      "pipeline_unchanged",
    );
  });

  it("the terminated clone points to the origin; the open one has no chain", () => {
    expect(montaPayloadDoClone(origin("lost"), stage).retomado_de_lead_id).toBe(origin("lost").id);
    expect(montaPayloadDoClone(origin("open"), stage).retomado_de_lead_id).toBeNull();
  });
});

describe("the triple of migration 0425 — column, FK and record", () => {
  const root = process.cwd();
  const files = readdirSync(join(root, "supabase", "migrations"));
  const name = files.find((a) => a.includes("_0425_"));

  it("exists, and the migration creates the column with FK and index", () => {
    expect(name).toBeTruthy();
    const sql = readFileSync(join(root, "supabase", "migrations", name ?? ""), "utf8");
    expect(sql).toContain("retomado_de_lead_id uuid");
    expect(sql).toContain("fk_crm_leads_retomado_de_lead");
    expect(sql).toContain("on delete set null");
    expect(sql).toContain("idx_crm_leads_retomado_de_lead");
  });

  it("the baseline appendix mirrors the migration (fresh installation receives the column)", () => {
    const baseline = readFileSync(join(root, "supabase", "baseline.sql"), "utf8");
    expect(baseline).toContain("retomado_de_lead_id uuid");
    expect(baseline).toContain("fk_crm_leads_retomado_de_lead");
    expect(baseline).toContain("on delete set null");
    expect(baseline).toContain("idx_crm_leads_retomado_de_lead");
  });

  it("the MANIFEST registers, and the generated types have the column in the THREE blocks", () => {
    const manifest = readFileSync(join(root, "supabase", "migrations", "MANIFEST.md"), "utf8");
    expect(manifest).toContain("0425_retomada_como_novo_negocio");



    type Leads = Database["public"]["Tables"]["crm_leads"];
    expectTypeOf<Leads["Row"]["retomado_de_lead_id"]>().toEqualTypeOf<string | null>();
    expectTypeOf<Leads["Insert"]["retomado_de_lead_id"]>()
      .toEqualTypeOf<string | null | undefined>();
    expectTypeOf<Leads["Update"]["retomado_de_lead_id"]>()
      .toEqualTypeOf<string | null | undefined>();
  });
});
