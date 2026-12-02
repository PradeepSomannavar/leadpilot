import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/app/api/v1/contacts/_handler", () => ({ createContactHandler: vi.fn() }));
vi.mock("@/app/api/v1/leads/_handler", () => ({ createLeadHandler: vi.fn() }));
vi.mock("@/lib/atendimento/origem", () => ({
  beginServiceAtOrigin: vi.fn(),
  assertServiceBoundarySupabase: vi.fn(),
}));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  TAMANHO_MAXIMO_DO_BRIEFING,
  TAMANHO_MINIMO_DO_BRIEFING,
  prospectingInputSchema,
} from "@/lib/prospecting/schema";
import { previaDoAgente } from "@/lib/prospecting/previa";
import {
  CONGELA_BRIEFING_DOS_ABORDADOS_SQL,
  DESCARTA_PREVIAS_DA_FILA_SQL,
  EDICAO_DO_BRIEFING_SQL,
  MENSAGEM_DE_CAMPANHA_PAUSADA_PARA_EDITAR,
  editBriefing,
} from "@/lib/prospecting/store";

const ORG = "0c120000-0000-4000-8000-000000000001";
const CAMPAIGN = "0c120000-1111-4000-8000-000000000001";

const NEW = {
  instruction: "Ofereça uma auditoria gratuita do site e proponha conversar 15 minutos.",
  qualification: "Confirmou que recebe pedidos pelo WhatsApp e quer responder mais rápido.",
  ofertas: ["site", "automacao_crm"] as const,
};

type Row = { status: string; config: Record<string, unknown> | null };


function poolOfLie(campaignRow: Row | null, updates = true) {
  const queries: { texto: string; params: unknown[] }[] = [];
  const customer = {
    query: vi.fn(async (text: string, params: unknown[] = []) => {
      queries.push({ texto: text, params });
      if (text.includes("pg_try_advisory_lock")) return { rows: [{ locked: true }] };
      if (text.startsWith("select status, config"))
        return { rows: campaignRow ? [campaignRow] : [] };
      if (text === EDICAO_DO_BRIEFING_SQL) return { rows: updates ? [{ id: CAMPAIGN }] : [] };
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  return { pool: { connect: async () => customer } as never, consultas: queries };
}
const wrote = (queries: { texto: string }[]) =>
  queries.some((q) => q.texto === EDICAO_DO_BRIEFING_SQL);

describe("editBriefing: only campaign paused, only from this organization", () => {
  it("campaign that does not exist: 404, without writing", async () => {
    const { pool, consultas: queries } = poolOfLie(null);
    await expect(editBriefing(pool, ORG, CAMPAIGN, { ...NEW, ofertas: [...NEW.ofertas] })).rejects.toMatchObject(
      { status: 404 },
    );
    expect(wrote(queries)).toBe(false);
  });

  it.each(["running", "draft", "completed"])(
    "campaign %s: 409 (the SAME ruler as the sisters), without writing",
    async (status) => {
      const { pool, consultas: queries } = poolOfLie({
        status,
        config: { instruction: "Texto antigo.", qualification: "Critério antigo." },
      });
      await expect(
        editBriefing(pool, ORG, CAMPAIGN, { ...NEW, ofertas: [...NEW.ofertas] }),
      ).rejects.toMatchObject({
        status: 409,
        message: MENSAGEM_DE_CAMPANHA_PAUSADA_PARA_EDITAR,
      });
      expect(wrote(queries)).toBe(false);
    },
  );

  it("no configuration (never started): 409, no writing", async () => {
    const { pool, consultas: queries } = poolOfLie({ status: "paused", config: null });
    await expect(
      editBriefing(pool, ORG, CAMPAIGN, { ...NEW, ofertas: [...NEW.ofertas] }),
    ).rejects.toMatchObject({ status: 409 });
    expect(wrote(queries)).toBe(false);
  });

  it("paused: writes with organization, id and the three fields, and returns from which text to which text", async () => {
    const { pool, consultas: queries } = poolOfLie({
      status: "paused",
      config: {
        instruction: "Texto antigo, ainda em uso.",
        qualification: "Critério antigo.",
        ofertas: ["site"],
      },
    });
    const result = await editBriefing(pool, ORG, CAMPAIGN, {
      ...NEW,
      ofertas: [...NEW.ofertas],
    });
    expect(result).toEqual({
      previous: {
        instruction: "Texto antigo, ainda em uso.",
        qualification: "Critério antigo.",
        ofertas: ["site"],
      },
      next: {
        instruction: NEW.instruction,
        qualification: NEW.qualification,
        ofertas: [...NEW.ofertas],
      },
    });
    const write = queries.find((q) => q.texto === EDICAO_DO_BRIEFING_SQL);
    expect(write?.params).toEqual([
      ORG,
      CAMPAIGN,
      NEW.instruction,
      NEW.qualification,
      JSON.stringify(NEW.ofertas),
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    ]);


    const texts = queries.map((q) => q.texto);
    const congela = queries.find((q) => q.texto === CONGELA_BRIEFING_DOS_ABORDADOS_SQL);
    expect(congela?.params).toEqual([
      ORG,
      CAMPAIGN,
      JSON.stringify({
        instruction: "Texto antigo, ainda em uso.",
        qualification: "Critério antigo.",
        ofertas: ["site"],
      }),
    ]);
    expect(texts.indexOf("begin")).toBeLessThan(texts.indexOf(EDICAO_DO_BRIEFING_SQL));
    expect(texts.indexOf(DESCARTA_PREVIAS_DA_FILA_SQL)).toBeLessThan(texts.indexOf("commit"));
  });

  it("old campaign without recorded offers: `previous` comes out null, does not disappear", async () => {
    const { pool } = poolOfLie({ status: "paused", config: { daily_limit: 10 } });
    const result = await editBriefing(pool, ORG, CAMPAIGN, {
      ...NEW,
      ofertas: [...NEW.ofertas],
    });
    expect(result.previous).toEqual({
      instruction: null,
      qualification: null,
      ofertas: null,
    });
  });

  it("someone resumed between reading and writing: `where` refused and the result is 409", async () => {
    const { pool, consultas: queries } = poolOfLie({ status: "paused", config: {} }, false);
    await expect(
      editBriefing(pool, ORG, CAMPAIGN, { ...NEW, ofertas: [...NEW.ofertas] }),
    ).rejects.toMatchObject({ status: 409 });

    const texts = queries.map((q) => q.texto);
    expect(texts).toContain("rollback");
    expect(texts).not.toContain(CONGELA_BRIEFING_DOS_ABORDADOS_SQL);
    expect(texts).not.toContain(DESCARTA_PREVIAS_DA_FILA_SQL);
  });
});

describe("the update text only changes the briefing and requires pause", () => {
  const text = EDICAO_DO_BRIEFING_SQL.replace(/\s+/g, " ");

  it("filters by organization and id", () => {
    expect(text).toContain("where organization_id = $1 and id = $2");
  });

  it("only changes paused campaign with configuration", () => {
    expect(text).toContain("status = 'paused' and config is not null");
  });

  it("merges with `||` in THREE keys and does not replace the entire configuration", () => {
    expect(text).toContain(
      "set config = config || jsonb_build_object('instruction', $3::text, 'qualification', $4::text, 'ofertas', $5::jsonb, 'briefing_editado_em', $6::text)",
    );
    expect(text).not.toMatch(/set config\s*=\s*\$/);
  });

  it("does not touch rhythm, labels, connection or agent", () => {
    for (const key of ["daily_limit", "interval_minutes", "contact_tags", "channel_session_id", "agent_id"]) {
      expect(text).not.toContain(key);
    }
  });
});

describe("the route accepts edit_briefing with the sisters' closed format", () => {
  const valido = { action: "edit_briefing", id: CAMPAIGN, ...NEW };

  it("accepts instruction, criteria and offers", () => {
    const parsed = prospectingInputSchema.parse(valido);
    expect(parsed).toMatchObject({
      action: "edit_briefing",
      instruction: NEW.instruction,
      qualification: NEW.qualification,
      ofertas: [...NEW.ofertas],
    });
  });

  it("trim the spaces at the ends", () => {
    const parsed = prospectingInputSchema.parse({
      ...valido,
      instruction: `   ${NEW.instruction}   `,
      qualification: `  ${NEW.qualification}  `,
    });
    expect(parsed).toMatchObject({ instruction: NEW.instruction, qualification: NEW.qualification });
  });

  it.each(["instruction", "qualification", "ofertas"])(
    "requires %s: omitted is an error, does not 'write the pattern without warning'",
    (field) => {
      const body: Record<string, unknown> = { ...valido };
      delete body[field];
      expect(prospectingInputSchema.safeParse(body).success).toBe(false);
    },
  );

  it("refuses empty offer, unknown offer and more than three", () => {
    for (const offers of [[], ["panfletagem"], ["site", "automacao_crm", "automacao_n8n", "site"]]) {
      expect(
        prospectingInputSchema.safeParse({ ...valido, ofertas: offers }).success,
        `ofertas=${JSON.stringify(offers)}`,
      ).toBe(false);
    }
  });

  it("refuses text below the floor and above the ceiling of the configuration", () => {
    expect(
      prospectingInputSchema.safeParse({ ...valido, instruction: "ok" }).success,
    ).toBe(false);
    expect(
      prospectingInputSchema.safeParse({
        ...valido,
        qualification: "x".repeat(TAMANHO_MAXIMO_DO_BRIEFING),
      }).success,
    ).toBe(true);
    expect(
      prospectingInputSchema.safeParse({
        ...valido,
        qualification: "x".repeat(TAMANHO_MAXIMO_DO_BRIEFING + 1),
      }).success,
    ).toBe(false);
    expect(TAMANHO_MINIMO_DO_BRIEFING).toBeGreaterThan(1);
  });

  it("refuses additional field — connection, agent, funnel, legal basis and rhythm remain closed", () => {
    for (const field of [
      "agent_id",
      "channel_session_id",
      "pipeline_id",
      "qualified_stage_id",
      "legal_basis_ref",
      "daily_limit",
      "organization_id",
    ]) {
      expect(
        prospectingInputSchema.safeParse({ ...valido, [field]: "x" }).success,
        `o campo ${field} não pode passar por edit_briefing`,
      ).toBe(false);
    }
  });
});

describe("doc 358 › 1A: the new text does not reach those who have already been addressed, nor does the old draft", () => {
  it("freezes only those who have already been approached, only in this campaign, and does not overwrite the first frozen", () => {
    const text = CONGELA_BRIEFING_DOS_ABORDADOS_SQL;
    expect(text).toContain("where organization_id = $1 and campaign_id = $2");
    expect(text).toContain("status in ('sending','sent')");
    expect(text).toContain("not (data ? 'briefing')");
  });

  it("discards the preview only for those still in the queue", () => {
    const text = DESCARTA_PREVIAS_DA_FILA_SQL;
    expect(text).toContain("where organization_id = $1 and campaign_id = $2");
    expect(text).toContain("status in ('new','queued')");
    expect(text).toContain("data - 'previa'");
  });

  const AGENT = "0c120000-2222-4000-8000-000000000001";
  const site = {
    ver: 1, classe: "sem-site", problemas: [], checklist: { tem: [], falta: [] },
    final_url: null, http_status: null, tempo_ms: null, conteudo_resumo: null,
    pagespeed: null, verificado_em: "2026-11-01T00:00:00.000Z", provisorio: false, tentativas: 0,
  } as never;
  const preview = (stamp?: string) => ({
    website: null,
    site,
    previa: {
      texto: "Olá! Rascunho escrito com o texto da campanha.",
      baseada_em: "sem-site@2026-11-01T00:00:00.000Z",
      gerada_em: "2026-11-01T00:00:00.000Z",
      agente_id: AGENT,
      ...(stamp ? { briefing_editado_em: stamp } : {}),
    },
  });

  it("campaign never edited: the preview without a stamp is still valid when sent", () => {
    expect(previaDoAgente(preview(), AGENT, undefined)).not.toBeNull();
  });

  it("edited campaign: the preview before editing (without stamp or with the old one) does not appear", () => {
    const now = "2026-11-15T12:00:00.000Z";
    expect(previaDoAgente(preview(), AGENT, now)).toBeNull();
    expect(previaDoAgente(preview("2026-11-10T12:00:00.000Z"), AGENT, now)).toBeNull();
    expect(previaDoAgente(preview(now), AGENT, now)).not.toBeNull();
  });
});
