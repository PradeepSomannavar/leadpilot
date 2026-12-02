import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import {
  confereCampoLido,
  proporCamposDoNegocio,
  propostaVencida,
  valorDoTipoAceitavel,
  vencePropostasDeCampo,
} from "./proposta-de-campos-por-documento";
import type { CustomFieldDef } from "@/lib/schemas/settings";

type Row = Record<string, unknown>;

const ORG = "9a0b7e00-0000-4000-8000-000000000001";
const LEAD = "c2b0b7e0-0000-4000-8000-000000000003";
const PIPELINE = "d3b0b7e0-0000-4000-8000-000000000004";


const PIPELINELocal = {
  fields: [
    { key: "localizador", label: "Localizador", type: "text", padrao: "^[A-Z0-9]{6}$" },
    {
      key: "destino",
      label: "Destino",
      type: "select",
      options: [
        { value: "maceio-al", label: "Maceió (AL)" },
        { value: "gramado", label: "Gramado" },
      ],
    },
    { key: "ida", label: "Data de ida", type: "date" },
    { key: "valor_passagem", label: "Valor da passagem", type: "number" },

    { key: "nome_passageiro", label: "Nome do passageiro", type: "text", escopo: "contato" },
  ],
};

function dbFake(options: {
  lead: Row | null;
  settings?: unknown;
  erroNoInsert?: { code?: string };
  propostaPendente?: Row | null;
}) {
  const insertedItems: Row[] = [];
  const cardTouches: string[] = [];
  const proposalsClosed: Row[] = [];
  const db = {
    from(table: string) {
      if (table === "crm_leads") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: options.lead, error: null }),
              }),
            }),
          }),
          update: (patch: Row) => {
            cardTouches.push(JSON.stringify(patch));
            return { eq: () => ({ eq: async () => ({ data: null, error: null }) }) };
          },
        };
      }
      if (table === "crm_pipelines") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: options.settings === undefined || options.settings === null ? null : { settings: options.settings },
                error: null,
              }),
            }),
          }),
        };
      }
      return {


        select: () => {
          const q = {
            eq: () => q,
            maybeSingle: async () => ({ data: options.propostaPendente ?? null, error: null }),
          };
          return q;
        },
        update: (patch: Row) => {
          const q = {
            eq: () => q,
            select: () => q,
            maybeSingle: async () => {
              proposalsClosed.push(patch);
              return { data: { id: "encerrada" }, error: null };
            },
          };
          return q;
        },
        insert: (row: Row) => {
          insertedItems.push(row);
          return {
            select: () => ({
              single: async () => {


                const blocks =
                  options.erroNoInsert && (insertedItems.length === 1 || !options.propostaPendente);
                return blocks
                  ? { data: null, error: options.erroNoInsert }
                  : { data: { id: `proposta-${insertedItems.length}` }, error: null };
              },
            }),
          };
        },
      };
    },
  };
  return { db: db as unknown as SupabaseClient, inseridas: insertedItems, toquesNoCard: cardTouches, propostasEncerradas: proposalsClosed };
}

const leadOfCard = (customFields: unknown): Row => ({
  id: LEAD,
  pipeline_id: PIPELINE,
  custom_fields: customFields,
});

describe("proposal STARTS in queue and card stays untouched", () => {
  it("creates lead_field_proposals row with value, previous value and excerpt; does NOT write card", async () => {
    const { db, inseridas: insertedItems, toquesNoCard: cardTouches } = dbFake({ lead: leadOfCard({}), settings: PIPELINELocal });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [{ campo: "localizador", valor: "ABC123", trecho: "Localizador: ABC123 — confirmação da reserva" }],
      attachmentId: "e4c0b7e0-0000-4000-8000-000000000005",
    });

    expect(r.criadas, JSON.stringify(r)).toHaveLength(1);
    expect(r.recusadas).toHaveLength(0);
    expect(insertedItems).toHaveLength(1);
    expect(insertedItems[0]).toMatchObject({
      organization_id: ORG,
      lead_id: LEAD,
      campo: "localizador",
      valor_proposto: "ABC123",
      valor_anterior: null,
      attachment_id: "e4c0b7e0-0000-4000-8000-000000000005",
    });
    expect(String(insertedItems[0]?.trecho)).toContain("ABC123");


    expect(cardTouches).toEqual([]);
  });

  it("value EQUAL to existing card value creates no proposal: nothing to decide", async () => {
    const { db, inseridas: insertedItems } = dbFake({
      lead: leadOfCard({ localizador: "ABC123" }),
      settings: PIPELINELocal,
    });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [{ campo: "localizador", valor: "ABC123", trecho: "Localizador: ABC123" }],
    });

    expect(r).toEqual({ criadas: [], recusadas: [{ campo: "localizador", motivo: "valor_igual_ao_atual" }] });
    expect(insertedItems).toHaveLength(0);
  });

  it("repeated proposal for SAME field is rejection, not new row", async () => {
    const { db, inseridas: insertedItems } = dbFake({
      lead: leadOfCard({}),
      settings: PIPELINELocal,
      erroNoInsert: { code: "23505" },
    });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [{ campo: "localizador", valor: "ABC123", trecho: "Localizador: ABC123" }],
    });

    expect(r.criadas).toHaveLength(0);
    expect(r.recusadas).toEqual([{ campo: "localizador", motivo: "ja_existe_proposta" }]);
    expect(insertedItems).toHaveLength(1);
  });

  it("⭐ 23505 for EXPIRED proposal is not idempotency: closes it and creates new proposal", async () => {
    const { db, inseridas: insertedItems, propostasEncerradas: proposalsClosed } = dbFake({
      lead: leadOfCard({}),
      settings: PIPELINELocal,
      erroNoInsert: { code: "23505" },
      propostaPendente: {
        id: "vencida",
        status: "pending",
        expires_at: "2020-01-01T00:00:00.000Z",
      },
    });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [{ campo: "localizador", valor: "ABC123", trecho: "Localizador: ABC123" }],
    });

    expect(r.recusadas).toEqual([]);
    expect(r.criadas).toHaveLength(1);

    expect(proposalsClosed).toHaveLength(1);
    expect(proposalsClosed[0]).toMatchObject({ status: "expired" });
    expect(insertedItems).toHaveLength(2);
  });

  it("23505 for LIVE proposal remains idempotency: nothing closed", async () => {
    const { db, propostasEncerradas: proposalsClosed } = dbFake({
      lead: leadOfCard({}),
      settings: PIPELINELocal,
      erroNoInsert: { code: "23505" },
      propostaPendente: {
        id: "viva",
        status: "pending",
        expires_at: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
      },
    });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [{ campo: "localizador", valor: "ABC123", trecho: "Localizador: ABC123" }],
    });

    expect(r.recusadas).toEqual([{ campo: "localizador", motivo: "ja_existe_proposta" }]);
    expect(proposalsClosed).toHaveLength(0);
  });

  it("same key twice in batch: first wins, second rejected", async () => {
    const { db, inseridas: insertedItems } = dbFake({ lead: leadOfCard({}), settings: PIPELINELocal });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [
        { campo: "localizador", valor: "ABC123", trecho: "Localizador: ABC123" },
        { campo: "localizador", valor: "XYZ789", trecho: "Localizador: XYZ789" },
      ],
    });

    expect(r.criadas).toHaveLength(1);
    expect(r.recusadas).toEqual([{ campo: "localizador", motivo: "ja_existe_proposta" }]);
    expect(insertedItems).toHaveLength(1);
  });

  it("deal absent from organization: rejection without proposal", async () => {
    const { db, inseridas: insertedItems } = dbFake({ lead: null, settings: PIPELINELocal });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [{ campo: "localizador", valor: "ABC123", trecho: "Localizador: ABC123" }],
    });

    expect(r.recusadas).toEqual([{ campo: "localizador", motivo: "negocio_nao_encontrado" }]);
    expect(insertedItems).toHaveLength(0);
  });

  it("unreadable pipeline does not become outside-pipeline: honest reason is funil_sem_campos", async () => {
    const { db, inseridas: insertedItems } = dbFake({ lead: leadOfCard({}), settings: null });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [{ campo: "localizador", valor: "ABC123", trecho: "Localizador: ABC123" }],
    });

    expect(r.recusadas).toEqual([{ campo: "localizador", motivo: "funil_sem_campos" }]);
    expect(insertedItems).toHaveLength(0);
  });
});

describe("proposal applies ONLY to pipeline fields (card)", () => {
  it("undeclared pipeline key rejected: no proposal outside pipeline.settings.fields", async () => {
    const { db, inseridas: insertedItems } = dbFake({ lead: leadOfCard({}), settings: PIPELINELocal });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [{ campo: "nome_do_hotel", valor: "Playa", trecho: "Hotel Playa del Mar" }],
    });

    expect(r.criadas).toHaveLength(0);
    expect(r.recusadas).toEqual([{ campo: "nome_do_hotel", motivo: "campo_fora_do_funil" }]);
    expect(insertedItems).toHaveLength(0);
  });

  it("CONTACT-scoped field has own reason: value belongs in contact record, not card", async () => {
    const { db, inseridas: insertedItems } = dbFake({ lead: leadOfCard({}), settings: PIPELINELocal });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [{ campo: "nome_passageiro", valor: "Maria Silva", trecho: "Passageiro: Maria Silva" }],
    });

    expect(r.recusadas).toEqual([{ campo: "nome_passageiro", motivo: "campo_do_contato" }]);
    expect(insertedItems).toHaveLength(0);
  });
});

describe("without source excerpt no proposal is created", () => {
  it("rejects extracted value without excerpt: confirmation would be faith", async () => {
    const { db, inseridas: insertedItems } = dbFake({ lead: leadOfCard({}), settings: PIPELINELocal });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [{ campo: "localizador", valor: "ABC123" }],
    });

    expect(r.recusadas).toEqual([{ campo: "localizador", motivo: "sem_trecho" }]);
    expect(insertedItems).toHaveLength(0);
  });

  it("blank excerpt also invalid", async () => {
    const { db } = dbFake({ lead: leadOfCard({}), settings: PIPELINELocal });
    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [{ campo: "localizador", valor: "ABC123", trecho: "   " }],
    });
    expect(r.recusadas[0]?.motivo).toBe("sem_trecho");
  });
});

describe("type, list and padrao: accepted and rejected shapes", () => {
  it("select matches CANONICAL value/label ignoring case and accents", async () => {
    const { db, inseridas: insertedItems } = dbFake({ lead: leadOfCard({}), settings: PIPELINELocal });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,


      campos: [{ campo: "destino", valor: "MACEIÓ (AL)", trecho: "Destino: Maceió" }],
    });

    expect(r.criadas, JSON.stringify(r)).toHaveLength(1);
    expect(insertedItems[0]?.valor_proposto).toBe("maceio-al");
  });

  it("unlisted select rejected: seventh spelling creates no proposal", async () => {
    const { db, inseridas: insertedItems } = dbFake({ lead: leadOfCard({}), settings: PIPELINELocal });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [{ campo: "destino", valor: "Recife", trecho: "Destino: Recife" }],
    });

    expect(r.recusadas).toEqual([{ campo: "destino", motivo: "fora_da_lista" }]);
    expect(insertedItems).toHaveLength(0);
  });

  it("padrao (#2730): malformed locator rejected with PATTERN reason", async () => {
    const { db } = dbFake({ lead: leadOfCard({}), settings: PIPELINELocal });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [{ campo: "localizador", valor: "abc-1", trecho: "Localizador: abc-1" }],
    });

    expect(r.recusadas).toEqual([{ campo: "localizador", motivo: "fora_do_padrao" }]);
  });

  it("invalid pipeline padrao closes gate with padrao_invalido, never passes", () => {
    const def = { key: "localizador", label: "Localizador", type: "text", padrao: "^(" } as CustomFieldDef;
    const v = confereCampoLido(def, "ABC123");
    expect(v).toEqual({ ok: false, motivo: "padrao_invalido" });
  });

  it("date-shaped value without valid calendar date rejected: trigger could never reach it", () => {
    const def = { key: "ida", label: "Data de ida", type: "date" } as CustomFieldDef;
    expect(confereCampoLido(def, "2026-02-30")).toEqual({ ok: false, motivo: "valor_invalido" });
    expect(confereCampoLido(def, "2026-03-01")).toEqual({ ok: true, valor: "2026-03-01" });
  });

  it("voucher value becomes NUMBER (1.234,56 → 1234.56); non-number rejected", () => {
    const def = { key: "valor_passagem", label: "Value", type: "number" } as CustomFieldDef;
    expect(valorDoTipoAceitavel(def, "R$ 1.234,56")).toEqual({ ok: true, valor: 1234.56 });
    expect(valorDoTipoAceitavel(def, "mil e duzentos")).toEqual({ ok: false, motivo: "valor_invalido" });
  });

  it("file is not text value: file field rejected, document is attachment", () => {
    const def = { key: "voucher", label: "Voucher", type: "file" } as CustomFieldDef;
    expect(valorDoTipoAceitavel(def, "/storage/voucher.pdf")).toEqual({ ok: false, motivo: "valor_invalido" });
  });
});

describe("document batch: created and rejected proposals side by side", () => {
  it("rejections do not prevent valid proposals from SAME document", async () => {
    const { db, inseridas: insertedItems } = dbFake({ lead: leadOfCard({}), settings: PIPELINELocal });

    const r = await proporCamposDoNegocio(db, {
      organizationId: ORG,
      leadId: LEAD,
      campos: [
        { campo: "localizador", valor: "ABC123", trecho: "Localizador ABC123" },
        { campo: "nome_do_hotel", valor: "Playa", trecho: "Hotel Playa" },
        { campo: "destino", valor: "Recife", trecho: "Destino: Recife" },
        { campo: "ida", valor: "2026-03-01", trecho: "Ida: 01/03/2026" },
      ],
    });

    expect(r.criadas.map((c) => c.campo).sort()).toEqual(["ida", "localizador"]);
    expect(r.recusadas).toEqual([
      { campo: "nome_do_hotel", motivo: "campo_fora_do_funil" },
      { campo: "destino", motivo: "fora_da_lista" },
    ]);
    expect(insertedItems).toHaveLength(2);
  });
});

function dbOfSweep(rows: Row[]) {
  const closed: string[] = [];
  const b: Record<string, unknown> = {
    select: () => b,
    eq: (column: string, value: unknown) => {
      (b.filtros as ((l: Row) => boolean)[]).push((l) => l[column] === value);
      return b;
    },
    lt: (column: string, value: unknown) => {
      (b.filtros as ((l: Row) => boolean)[]).push((l) => String(l[column]) < String(value));
      return b;
    },
    update: (patch: Row) => {
      b.patch = patch;
      return b;
    },
    then: (ok: (r: { data: unknown; error: null }) => unknown) => {
      if (b.patch) {
        const target = rows.filter((l) => (b.filtros as ((x: Row) => boolean)[]).every((f) => f(l)));
        for (const l of target) {
          Object.assign(l, b.patch as Row);
          closed.push(String(l.id));
        }
        return Promise.resolve({ data: null, error: null }).then(ok);
      }
      const data = rows.filter((l) => (b.filtros as ((x: Row) => boolean)[]).every((f) => f(l)));
      return Promise.resolve({ data, error: null }).then(ok);
    },
  };
  const customer = {
    from: () => {
      b.filtros = [];
      delete b.patch;
      return b;
    },
  };
  return { cliente: customer as unknown as SupabaseClient, encerradas: closed, linhas: rows };
}

describe("deadline rule: expired means `expires_at <= agora`", () => {
  it("⭐ exact expiry instant is ALREADY expired: matches read `.gt()`", () => {
    const now = new Date("2026-10-26T12:00:00.000Z");


    expect(propostaVencida({ expires_at: now.toISOString() }, now)).toBe(true);
    expect(propostaVencida({ expires_at: "2026-10-26T12:00:00.001Z" }, now)).toBe(false);
  });

  it("unreadable date does NOT expire: deleting pending work due to `NaN` would be worse", () => {
    expect(propostaVencida({ expires_at: "ontem" }, new Date())).toBe(false);
    expect(propostaVencida({ expires_at: null }, new Date())).toBe(false);
  });
});

describe("SWEEP expires only overdue pending proposals", () => {
  const now = new Date("2026-10-26T12:00:00.000Z");

  it("⭐ closes expired proposals WITHOUT touching live or decided ones", async () => {
    const { cliente: customer, linhas: rows } = dbOfSweep([
      { id: "vencida", organization_id: ORG, status: "pending", expires_at: "2026-10-20T00:00:00.000Z" },
      { id: "viva", organization_id: ORG, status: "pending", expires_at: "2026-11-01T00:00:00.000Z" },
      { id: "ja-decida", organization_id: ORG, status: "accepted", expires_at: "2020-01-01T00:00:00.000Z" },
      { id: "de-outra-org", organization_id: "outra", status: "pending", expires_at: "2020-01-01T00:00:00.000Z" },
    ]);

    const r = await vencePropostasDeCampo(customer, ORG, now);

    expect(r.vencidas).toBe(1);
    expect(rows.map((l) => [l.id, l.status])).toEqual([
      ["vencida", "expired"],
      ["viva", "pending"],
      ["ja-decida", "accepted"],
      ["de-outra-org", "pending"],
    ]);


    expect(rows[0]!.decided_at).toBe(now.toISOString());
    expect(rows[0]!.expires_at).toBe("2026-10-20T00:00:00.000Z");
  });

  it("idempotent: second pass finds nothing", async () => {
    const { cliente: customer, linhas: rows } = dbOfSweep([
      { id: "v", organization_id: ORG, status: "pending", expires_at: "2026-10-20T00:00:00.000Z" },
    ]);

    await vencePropostasDeCampo(customer, ORG, now);
    const second = await vencePropostasDeCampo(customer, ORG, new Date("2026-10-27T12:00:00.000Z"));

    expect(second.vencidas).toBe(0);
    expect(rows[0]!.status).toBe("expired");
  });
});
