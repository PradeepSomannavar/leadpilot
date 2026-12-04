import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { CAMPOS_PROPONIVEIS, proporDadoDoContato, valorAceitavel } from "./proposta-de-dado";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async () => ({ data: null, error: null }) }),
}));

const DIR_MIGRATIONS = join(process.cwd(), "supabase", "migrations");
const BASELINE = join(process.cwd(), "supabase", "baseline.sql");

function vocabularyFinal(text: string, constraint: string): string[] {
  const blocks = [
    ...text.matchAll(
      new RegExp(`${constraint}\\s+check\\s*\\(([\\s\\S]{0,400}?)\\)\\s*;`, "gi"),
    ),
  ];
  const last = blocks.at(-1)?.[1] ?? "";
  const literals = [...last.matchAll(/'([a-z_0-9]+)'/g)].map((m) => m[1]!);
  return [...new Set(literals)];
}

const CONSTR = "contact_field_proposals_campo_check";

function textOfChain(): string {
  const files = readdirSync(DIR_MIGRATIONS)
    .filter((a) => a.endsWith(".sql"))
    .sort();
  return files.map((a) => readFileSync(join(DIR_MIGRATIONS, a), "utf8")).join("\n");
}

describe("Code and database lists define the SAME boundary", () => {
  it("The migration chain accepts every code-proposable field", () => {
    const database = vocabularyFinal(textOfChain(), CONSTR);
    expect(database, "o CHECK da cadeia não aceita o que o código propõe — a proposta morreria em 23514").toEqual(
      [...CAMPOS_PROPONIVEIS],
    );
  });

  it("The self-host baseline accepts every code-proposable field", () => {
    const databaseLocal = vocabularyFinal(readFileSync(BASELINE, "utf8"), CONSTR);
    expect(databaseLocal, "o baseline ficou para trás da cadeia: a VPS de quem instala recusaria o nascimento").toEqual(
      [...CAMPOS_PROPONIVEIS],
    );
  });
});

describe("Birthdate is proposable data with a required format", () => {
  it("Enters the closed field list", () => {
    expect(CAMPOS_PROPONIVEIS).toContain("birthdate");
  });

  it("Accepts the SAME format as column and PATCH: AAAA-MM-DD", () => {
    expect(valorAceitavel("birthdate", "1990-09-14")).toBe(true);
    expect(valorAceitavel("birthdate", "2024-02-29")).toBe(true);
  });

  it("Rejects date-shaped non-dates that cron could not trigger", () => {
    expect(valorAceitavel("birthdate", "1990-02-30")).toBe(false);
    expect(valorAceitavel("birthdate", "2023-02-29")).toBe(false);
    expect(valorAceitavel("birthdate", "1990-13-01")).toBe(false);
  });

  it("Rejects formats not saved by the screen and colloquial Brazilian shorthand", () => {
    expect(valorAceitavel("birthdate", "14/09/1990")).toBe(false);
    expect(valorAceitavel("birthdate", "14-09-1990")).toBe(false);
    expect(valorAceitavel("birthdate", "14 de setembro de 1990")).toBe(false);
  });

  it("Rejects future birthdates", () => {
    expect(valorAceitavel("birthdate", "2999-01-01")).toBe(false);
  });
});

type Row = Record<string, unknown>;

function dbFake(contact: Row | null) {
  const insertedItems: Row[] = [];
  const db = {
    from(table: string) {
      if (table === "contacts") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: contact, error: null }),
              }),
            }),
          }),
        };
      }
      return {
        insert: (row: Row) => {
          insertedItems.push(row);
          return {
            select: () => ({ single: async () => ({ data: { id: "proposta-1" }, error: null }) }),
          };
        },
      };
    },
  };
  return { db: db as unknown as SupabaseClient, inseridas: insertedItems };
}

const ORG = "9a0b7e00-0000-4000-8000-000000000001";
const CONTACT = "b1a0b7e0-0000-4000-8000-000000000002";
const LEAD = "c2b0b7e0-0000-4000-8000-000000000003";
const PIPELINE = "d3b0b7e0-0000-4000-8000-000000000004";

describe("Propose birthdate", () => {
  it("Creates a queue row without touching registration", async () => {
    const { db, inseridas: insertedItemsLocal } = dbFake({
      id: CONTACT,
      is_anonymized: false,
      email: null,
      name: null,
      phone_number: null,
      birthdate: null,
    });

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTACT,
      campo: "birthdate",
      valor: "1990-09-14",
      trecho: "nasci em 14 de setembro de 1990",
    });

    expect(r.criada, JSON.stringify(r)).toBe(true);
    expect(insertedItemsLocal).toHaveLength(1);
    expect(insertedItemsLocal[0]).toMatchObject({
      campo: "birthdate",
      valor_proposto: "1990-09-14",
      valor_anterior: null,
      organization_id: ORG,
      contact_id: CONTACT,
    });
  });

  it("A value EQUAL to the stored one produces no proposal because no decision is needed", async () => {
    const { db, inseridas: insertedItemsLocal2 } = dbFake({
      id: CONTACT,
      is_anonymized: false,
      email: null,
      name: null,
      phone_number: null,
      birthdate: "1990-09-14",
    });

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTACT,
      campo: "birthdate",
      valor: " 1990-09-14 ",
    });

    expect(r).toEqual({ criada: false, motivo: "valor_igual_ao_atual" });
    expect(insertedItemsLocal2).toHaveLength(0);
  });

  it("Invalid format rejects BEFORE the row exists", async () => {
    const { db, inseridas: insertedItemsLocal3 } = dbFake({ id: CONTACT, is_anonymized: false, birthdate: null });

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTACT,
      campo: "birthdate",
      valor: "14/09/1990",
    });

    expect(r).toEqual({ criada: false, motivo: "valor_invalido" });
    expect(insertedItemsLocal3).toHaveLength(0);
  });
});

function dbOfPhone(
  contactLocal: Row,
  option: {
    linhasAtualizadas?: number;
    erroNoUpdate?: { code?: string; message: string };
    settings?: unknown;
    leads?: Row[];
  } = {},
) {
  const insertedItemsLocal4: Row[] = [];
  const updates: Array<{ patch: Row; filtros: Record<string, unknown> }> = [];
  const activities: Row[] = [];

  const db = {
    from(tableLocal: string) {
      if (tableLocal === "contacts") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: contactLocal, error: null }),
              }),
            }),
          }),
          update: (patch: Row) => {
            const filters: Record<string, unknown> = {};
            const chain = {
              eq: (column: string, value: unknown) => {
                filters[column] = value;
                return chain;
              },
              is: (columnLocal: string, valueLocal: unknown) => {
                filters[`${columnLocal} IS`] = valueLocal;
                return chain;
              },
              select: async () => {
                updates.push({ patch, filtros: filters });
                if (option.erroNoUpdate) return { data: null, error: option.erroNoUpdate };
                const locked = filters["phone_number IS"] === null;
                const rows = locked ? (option.linhasAtualizadas ?? 1) : 0;
                return { data: rows > 0 ? [{ id: contactLocal.id }] : [], error: null };
              },
            };
            return chain;
          },
        };
      }
      if (tableLocal === "organizations") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: { settings: option.settings ?? null }, error: null }),
            }),
          }),
        };
      }
      if (tableLocal === "crm_leads") {
        return {
          select: () => ({
            eq: () => ({
              eq: async () => ({
                data:
                  option.leads ??
                  [
                    {
                      id: LEAD,
                      organization_id: ORG,
                      pipeline_id: PIPELINE,
                      status: "open",
                      last_activity_at: null,
                      created_at: "2026-10-01T00:00:00.000Z",
                    },
                  ],
                error: null,
              }),
            }),
          }),
        };
      }
      if (tableLocal === "crm_pipelines") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  limit: () => ({
                    maybeSingle: async () => ({ data: { id: PIPELINE }, error: null }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (tableLocal === "crm_lead_activities") {
        return {
          insert: (rowLocal: Row) => {
            activities.push(rowLocal);
            return { error: null };
          },
        };
      }
      return {
        insert: (rowLocal2: Row) => {
          insertedItemsLocal4.push(rowLocal2);
          return {
            select: () => ({ single: async () => ({ data: { id: "proposta-1" }, error: null }) }),
          };
        },
      };
    },
  };
  return { db: db as unknown as SupabaseClient, inseridas: insertedItemsLocal4, atualizacoes: updates, atividades: activities };
}

const RECORD_EMPTY: Row = {
  id: CONTACT,
  is_anonymized: false,
  email: null,
  name: null,
  phone_number: null,
  birthdate: null,
  consent: { marketing: { granted: true, granted_at: "2026-01-01T00:00:00.000Z" } },
};

const OPTION_ENABLED = { crm: { cliente_pela_agenda: false, telefone_de_ficha_vazia: true } };
const OPTION_DISABLED = { crm: { telefone_de_ficha_vazia: false } };

describe("#2593: customer-provided phone", () => {
  it("Case 1 — record WITHOUT phone and option ENABLED: automatically saves E.164 without a proposal", async () => {
    const { db, inseridas: insertedItemsLocal5, atualizacoes: updatesLocal, atividades: activitiesLocal } = dbOfPhone(
      { ...RECORD_EMPTY },
      { settings: OPTION_ENABLED },
    );

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTACT,
      campo: "phone_number",
      valor: "(11) 99999-8888",
      trecho: "meu número é (11) 99999-8888",
    });

    expect(r).toEqual({ criada: false, motivo: "aplicado_automaticamente", telefone: "+5511999998888" });
    expect(insertedItemsLocal5, "nada entra na fila de propostas quando o telefone já foi gravado").toHaveLength(0);

    expect(updatesLocal).toHaveLength(1);
    const { patch, filtros: filtersLocal } = updatesLocal[0]!;
    expect(patch.phone_number).toBe("+5511999998888");
    expect(filtersLocal).toMatchObject({ organization_id: ORG, id: CONTACT, "phone_number IS": null });
    expect(patch.consent).toMatchObject({
      marketing: { granted: true, granted_at: "2026-01-01T00:00:00.000Z" },
      transactional: {
        granted: true,
        granted_at: expect.any(String),
        source: expect.stringContaining("applied automatically"),
      },
    });
  });

  it("Case 1b — option DISABLED on a new installation without the key: phone becomes a PROPOSAL as before", async () => {
    const { db, inseridas: insertedItemsLocal6, atualizacoes: updatesLocal2, atividades: activitiesLocal2 } = dbOfPhone({ ...RECORD_EMPTY }, { settings: {} });

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTACT,
      campo: "phone_number",
      valor: "(11) 99999-8888",
      trecho: "meu número é (11) 99999-8888",
    });

    expect(r.criada, JSON.stringify(r)).toBe(true);
    expect(updatesLocal2, "desligada, o cadastro NÃO pode ser tocado").toHaveLength(0);
    expect(insertedItemsLocal6, "o dado ouvido segue PROPOSTO — é a regra da spec 17 §4b").toHaveLength(1);
    expect(insertedItemsLocal6[0]).toMatchObject({
      campo: "phone_number",
      valor_proposto: "+11999998888",
      organization_id: ORG,
      contact_id: CONTACT,
    });
    expect(activitiesLocal2, "proposta não gera rastro de gravação automática").toHaveLength(0);
  });

  it("Case 1c — explicitly DISABLED option still proposes", async () => {
    const { db, inseridas: insertedItemsLocal7, atualizacoes: updatesLocal3 } = dbOfPhone(
      { ...RECORD_EMPTY },
      { settings: OPTION_DISABLED },
    );

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTACT,
      campo: "phone_number",
      valor: "(11) 99999-8888",
    });

    expect(r.criada, JSON.stringify(r)).toBe(true);
    expect(updatesLocal3).toHaveLength(0);
    expect(insertedItemsLocal7).toHaveLength(1);
  });

  it("Timeline TRACE: enabling the option creates an applied-number activity", async () => {
    const { db, atividades: activitiesLocal3 } = dbOfPhone({ ...RECORD_EMPTY }, { settings: OPTION_ENABLED });

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTACT,
      campo: "phone_number",
      valor: "(11) 99999-8888",
      trecho: "meu número é (11) 99999-8888",
    });

    expect(r).toEqual({
      criada: false,
      motivo: "aplicado_automaticamente",
      telefone: "+5511999998888",
    });
    expect(activitiesLocal3, "a gravação automática precisa deixar rastro na timeline").toHaveLength(1);
    const a = activitiesLocal3[0]!;
    expect(a.type).toBe("contact_field_auto_applied");
    expect(a.contact_id).toBe(CONTACT);
    expect(a.lead_id).toBe(LEAD);
    expect(a.organization_id).toBe(ORG);
    expect(String(a.reason)).toContain("+5511999998888");
    expect(a.payload).toMatchObject({ campo: "phone_number", telefone: "+5511999998888" });
    expect(a.payload).toMatchObject({ trecho: "meu número é (11) 99999-8888" });
  });

  it("Without an open deal, no timeline row is possible; its absence does not break saving", async () => {
    const { db, atualizacoes: updatesLocal4, atividades: activitiesLocal4 } = dbOfPhone(
      { ...RECORD_EMPTY },
      { settings: OPTION_ENABLED, leads: [] },
    );

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTACT,
      campo: "phone_number",
      valor: "(11) 99999-8888",
    });

    expect(r).toEqual({ criada: false, motivo: "aplicado_automaticamente", telefone: "+5511999998888" });
    expect(updatesLocal4, "a ficha foi gravada mesmo sem negócio para pendurar o rastro").toHaveLength(1);
    expect(activitiesLocal4).toHaveLength(0);
  });

  it("Case 2 — a value not convertible to E.164 writes nothing to registration", async () => {
    const short = dbOfPhone({ ...RECORD_EMPTY }, { settings: OPTION_ENABLED });
    const r1 = await proporDadoDoContato(short.db, {
      organizationId: ORG,
      contactId: CONTACT,
      campo: "phone_number",
      valor: "123",
    });
    expect(r1).toEqual({ criada: false, motivo: "valor_invalido" });
    expect(short.atualizacoes, "valor inválido não pode encostar em contacts").toHaveLength(0);
    expect(short.inseridas).toHaveLength(0);

    const withoutDdi = dbOfPhone({ ...RECORD_EMPTY }, { settings: OPTION_ENABLED });
    const r2 = await proporDadoDoContato(withoutDdi.db, {
      organizationId: ORG,
      contactId: CONTACT,
      campo: "phone_number",
      valor: "12345678",
    });
    expect(r2.criada, JSON.stringify(r2)).toBe(true);
    expect(withoutDdi.atualizacoes, "sem DDI não há gravação automática").toHaveLength(0);
    expect(withoutDdi.inseridas).toHaveLength(1);
  });

  it("Case 3 — a record ALREADY holding a phone is not overwritten", async () => {
    const { db, inseridas: insertedItemsLocal8, atualizacoes: updatesLocal5 } = dbOfPhone(
      {
        ...RECORD_EMPTY,
        phone_number: "+551133334444",
      },
      { settings: OPTION_ENABLED },
    );

    const r = await proporDadoDoContato(db, {
      organizationId: ORG,
      contactId: CONTACT,
      campo: "phone_number",
      valor: "(11) 99999-8888",
      trecho: "agora é outro número",
    });

    expect(r.criada, JSON.stringify(r)).toBe(true);
    expect(updatesLocal5, "nenhum UPDATE sai daqui — sobrescrever é o defeito").toHaveLength(0);
    expect(insertedItemsLocal8).toHaveLength(1);
    expect(insertedItemsLocal8[0]).toMatchObject({
      campo: "phone_number",
      valor_anterior: "+551133334444",
      organization_id: ORG,
      contact_id: CONTACT,
    });
  });

  it("An UPDATE matching no row becomes a PROPOSAL without losing information or overwriting", async () => {
    const race = dbOfPhone({ ...RECORD_EMPTY }, { settings: OPTION_ENABLED, linhasAtualizadas: 0 });
    const r1 = await proporDadoDoContato(race.db, {
      organizationId: ORG,
      contactId: CONTACT,
      campo: "phone_number",
      valor: "(11) 99999-8888",
    });
    expect(r1.criada, JSON.stringify(r1)).toBe(true);
    expect(race.inseridas, "sem linha gravada, o número continua como proposta").toHaveLength(1);

    const duplicate = dbOfPhone(
      { ...RECORD_EMPTY },
      {
        settings: OPTION_ENABLED,
        erroNoUpdate: { code: "23505", message: "duplicate key value violates unique constraint" },
      },
    );
    const r2 = await proporDadoDoContato(duplicate.db, {
      organizationId: ORG,
      contactId: CONTACT,
      campo: "phone_number",
      valor: "(11) 99999-8888",
    });
    expect(r2.criada, JSON.stringify(r2)).toBe(true);
    expect(duplicate.inseridas).toHaveLength(1);
  });
});
