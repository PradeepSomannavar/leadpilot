import { describe, expect, it } from "vitest";

import {
  desativaRecorrenciaDoNegocio,
  diaDoMesDoNegocio,
  fimDaRecorrencia,
  recorrenciaDoNegocio,
} from "./recorrencia-do-negocio";

const ORG = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";
const PIPELINE = "77777777-7777-4777-8777-777777777777";
const ACCOUNT = "88888888-8888-4888-8888-888888888888";
const TEMPLATE = "99999999-9999-4999-8999-999999999999";

type RecordRow = Record<string, unknown>;


function reply(data: unknown, error: { message: string; code?: string } | null = null) {
  return {
    then(ok: (v: unknown) => unknown, errorLocal?: (e: unknown) => unknown) {
      return Promise.resolve({ data, error }).then(ok, errorLocal);
    },
  };
}

function databaseFake(
  options: {

    opcaoLigada?: boolean;
    moduloLigado?: boolean;
    moldeExistente?: RecordRow | null;
    contas?: RecordRow[];
    nomeDoFunil?: string | null;
    falhaInsert?: { message: string; code?: string } | null;
    falhaLeitura?: { message: string } | null;
    /** O que o UPDATE devolve: os moldes atingidos. */
    desativados?: RecordRow[];
    falhaUpdate?: { message: string } | null;
  } = {},
) {
  const writes: { tabela: string; dados: RecordRow }[] = [];
  const updates: { tabela: string; dados: RecordRow; filtros: RecordRow }[] = [];
  const filtersByUpdate: RecordRow[] = [];

  const chain = (table: string) => {
    const state: { filtros: RecordRow; inserido: RecordRow | null } = { filtros: {}, inserido: null };

    const resolveLocal = () => {
      if (state.inserido) {
        if (table === "recurring_entries" && options.falhaInsert) {
          return reply(null, options.falhaInsert);
        }
        return reply({ id: TEMPLATE });
      }
      switch (table) {
        case "platform_config":
          return reply([]);
        case "modulos_instalados":
          return reply(options.moduloLigado === false ? [] : [{ modulo: "financeiro" }]);
        case "recurring_entries":
          if (options.falhaLeitura) return reply(null, options.falhaLeitura);
          return reply(options.moldeExistente ?? null);
        case "financial_accounts":
          return reply((options.contas ?? [{ id: ACCOUNT }])[0] ?? null);
        case "crm_pipelines":
          return reply(
            options.nomeDoFunil === null ? null : { name: options.nomeDoFunil ?? "Sales" },
          );
        case "organizations":
          return reply({
            currency: "BRL",
            settings: { financeiro: { recorrencia_no_ganho: options.opcaoLigada !== false } },
          });
        default:
          throw new Error(`consulta inesperada no teste: ${table}`);
      }
    };

    const c: Record<string, unknown> = {};
    Object.assign(c, {
      select: () => c,
      eq: (column: string, value: unknown) => {
        state.filtros[column] = value;
        return c;
      },
      in: () => c,
      order: () => c,
      limit: () => c,
      insert: (dataLocal: RecordRow) => {
        state.inserido = dataLocal;
        writes.push({ tabela: table, dados: dataLocal });
        return c;
      },
      update: (dataLocal2: RecordRow) => {
        updates.push({ tabela: table, dados: dataLocal2, filtros: state.filtros });
        filtersByUpdate.push(state.filtros);
        return c;
      },
      maybeSingle: async () => resolveLocal(),
      single: async () => resolveLocal(),
      then: (ok: (v: unknown) => unknown, errorLocal2?: (e: unknown) => unknown) => {

        if (updates.length > 0) {
          return Promise.resolve({
            data: options.falhaUpdate ? null : (options.desativados ?? [{ id: TEMPLATE }]),
            error: options.falhaUpdate ?? null,
          }).then(ok, errorLocal2);
        }
        return Promise.resolve(resolveLocal()).then(ok, errorLocal2);
      },
    });
    return c;
  };

  const supabase = { from: (tableLocal: string) => chain(tableLocal) };

  return {
    supabase: supabase as never,
    escritas: writes,
    atualizacoes: updates,
    filtrosPorAtualizacao: filtersByUpdate,
  };
}

const input = (overwrite: Partial<Parameters<typeof recorrenciaDoNegocio>[1]> = {}) => ({
  organizationId: ORG,
  leadId: LEAD,
  pipelineId: PIPELINE,
  valorCents: 50_000,
  criadoEm: "2026-03-05T23:30:00.000Z",
  userId: "55555555-5555-4555-8555-555555555555",
  ...overwrite,
});

describe("diaDoMesDoNegocio", () => {
  it("UTC created_at gives the same day on every server", () => {

    expect(diaDoMesDoNegocio("2026-03-05T23:30:00.000Z")).toBe(5);
    expect(diaDoMesDoNegocio("2026-01-31T12:00:00.000Z")).toBe(31);
  });

  it("absent/unreadable dates default to day 1 without crashing wins", () => {
    expect(diaDoMesDoNegocio(null)).toBe(1);
    expect(diaDoMesDoNegocio("não é data")).toBe(1);
  });
});

describe("fimDaRecorrencia", () => {
  const NOV = new Date("2026-11-20T12:00:00Z");

  it("N months produce N periods from winning month on template day", () => {
    expect(fimDaRecorrencia(1, 5, NOV)).toBe("2026-11-05");
    expect(fimDaRecorrencia(12, 5, NOV)).toBe("2027-10-05");
  });

  it("nonexistent month days clamp to month's final day", () => {
    expect(fimDaRecorrencia(4, 31, NOV)).toBe("2027-02-28");
  });

  it("absent/unreadable term means no end date", () => {
    expect(fimDaRecorrencia(null, 5, NOV)).toBeNull();
    expect(fimDaRecorrencia(undefined, 5, NOV)).toBeNull();
    expect(fimDaRecorrencia(0, 5, NOV)).toBeNull();
  });
});

describe("recorrenciaDoNegocio — doc 312 = A", () => {
  it("disabled default means winning writes nothing", async () => {
    const fake = databaseFake({ opcaoLigada: false });

    const outcome = await recorrenciaDoNegocio(fake.supabase, input());

    expect(outcome).toEqual({ estado: "ignorado", motivo: "opcao_desligada" });
    expect(fake.escritas).toHaveLength(0);
    expect(fake.atualizacoes).toHaveLength(0);
  });

  it("recurring_months sets template end; absent term leaves ends_on null", async () => {
    const withDeadline = databaseFake();
    await recorrenciaDoNegocio(withDeadline.supabase, input({ meses: 12 }));
    expect(withDeadline.escritas[0]?.dados.ends_on).toBe(fimDaRecorrencia(12, 5));
    expect(withDeadline.escritas[0]?.dados.ends_on).not.toBeNull();

    const withoutDeadline = databaseFake();
    await recorrenciaDoNegocio(withoutDeadline.supabase, input());
    expect(withoutDeadline.escritas[0]?.dados.ends_on).toBeNull();
  });

  it("winning again after losing reactivates SAME template without duplication", async () => {
    const fakeLocal = databaseFake({ moldeExistente: { id: TEMPLATE, is_active: false, desativada_pela_perda: true } });

    const outcomeLocal = await recorrenciaDoNegocio(fakeLocal.supabase, input({ meses: 6 }));

    expect(outcomeLocal).toEqual({ estado: "reativado", recorrenciaId: TEMPLATE });
    expect(fakeLocal.escritas).toHaveLength(0);
    expect(fakeLocal.atualizacoes).toHaveLength(1);
    expect(fakeLocal.atualizacoes[0]).toMatchObject({
      tabela: "recurring_entries",
      dados: {
        is_active: true,
        desativada_pela_perda: false,
        amount_cents: 50_000,
        ends_on: fimDaRecorrencia(6, 5),
      },
      filtros: { id: TEMPLATE, organization_id: ORG },
    });
  });

  it("manually TEAM-disabled templates never reactivate on another win (#4256)", async () => {


    const fakeLocal2 = databaseFake({ moldeExistente: { id: TEMPLATE, is_active: false, desativada_pela_perda: false } });

    const outcomeLocal2 = await recorrenciaDoNegocio(fakeLocal2.supabase, input({ meses: 6 }));

    expect(outcomeLocal2).toEqual({ estado: "desligado_pela_equipe", recorrenciaId: TEMPLATE });
    expect(fakeLocal2.escritas).toHaveLength(0);
    expect(fakeLocal2.atualizacoes).toHaveLength(0);
  });
});

describe("recorrenciaDoNegocio", () => {
  it("recurring wins create ONE active template with amount, day and deal link", async () => {
    const fakeLocal3 = databaseFake();

    const outcomeLocal3 = await recorrenciaDoNegocio(fakeLocal3.supabase, input());

    expect(outcomeLocal3).toEqual({
      estado: "criado",
      recorrenciaId: TEMPLATE,
      valorCents: 50_000,
      diaDoMes: 5,
    });
    expect(fakeLocal3.escritas).toHaveLength(1);
    const [write] = fakeLocal3.escritas;
    expect(write).toMatchObject({
      tabela: "recurring_entries",
      dados: {
        organization_id: ORG,
        crm_lead_id: LEAD,
        account_id: ACCOUNT,
        direction: "in",
        amount_cents: 50_000,
        currency: "BRL",
        day_of_month: 5,
        is_active: true,
      },
    });


    expect((write?.dados as { name?: string } | undefined)?.name).toBe("Recurrence · Sales");
  });

  it("repeated wins return existing template without writes", async () => {
    const fakeLocal4 = databaseFake({ moldeExistente: { id: TEMPLATE, is_active: true } });

    const outcomeLocal4 = await recorrenciaDoNegocio(fakeLocal4.supabase, input());

    expect(outcomeLocal4).toEqual({ estado: "ja_existia", recorrenciaId: TEMPLATE });
    expect(fakeLocal4.escritas).toHaveLength(0);
  });

  it("unique index resolves concurrent wins; 23505 means ja_existia", async () => {
    const fakeLocal5 = databaseFake({
      falhaInsert: { message: "duplicate key value violates unique constraint", code: "23505" },
    });

    await expect(recorrenciaDoNegocio(fakeLocal5.supabase, input())).resolves.toEqual({
      estado: "ja_existia",
      recorrenciaId: null,
    });
  });

  it("undeclared amounts create no template and incur no database read", async () => {
    for (const valueCents of [null, 0, -100, 1.5, "50.000"]) {
      const fakeLocal6 = databaseFake();
      const outcomeLocal5 = await recorrenciaDoNegocio(fakeLocal6.supabase, input({ valorCents: valueCents }));
      expect(outcomeLocal5).toEqual({ estado: "ignorado", motivo: "sem_valor_valido" });
      expect(fakeLocal6.escritas).toHaveLength(0);
    }
  });

  it("missing finance module prevents invisible revenue records", async () => {
    const fakeLocal7 = databaseFake({ moduloLigado: false });

    const outcomeLocal6 = await recorrenciaDoNegocio(fakeLocal7.supabase, input());

    expect(outcomeLocal6).toEqual({
      estado: "ignorado",
      motivo: "modulo_financeiro_nao_instalado",
    });
    expect(fakeLocal7.escritas).toHaveLength(0);
  });

  it("no active organization account means ignored, without inventing accounts", async () => {
    const fakeLocal8 = databaseFake({ contas: [] });

    const outcomeLocal7 = await recorrenciaDoNegocio(fakeLocal8.supabase, input());

    expect(outcomeLocal7).toEqual({ estado: "ignorado", motivo: "sem_conta_financeira" });
    expect(fakeLocal8.escritas).toHaveLength(0);
  });

  it("write failures return falhou, never route exceptions", async () => {
    const fakeLocal9 = databaseFake({ falhaInsert: { message: "permissão negada" } });

    const outcomeLocal8 = await recorrenciaDoNegocio(fakeLocal9.supabase, input());

    expect(outcomeLocal8).toMatchObject({ estado: "falhou" });
  });
});

describe("desativaRecorrenciaDoNegocio", () => {
  it("disables THAT deal's template with organization filter", async () => {
    const fakeLocal10 = databaseFake({ desativados: [{ id: TEMPLATE }] });

    const outcomeLocal9 = await desativaRecorrenciaDoNegocio(fakeLocal10.supabase, {
      organizationId: ORG,
      leadId: LEAD,
    });

    expect(outcomeLocal9).toEqual({ estado: "desativado", recorrenciaId: TEMPLATE });
    expect(fakeLocal10.atualizacoes).toHaveLength(1);
    const [updateLocal] = fakeLocal10.atualizacoes;
    expect(updateLocal).toMatchObject({
      tabela: "recurring_entries",
      dados: { is_active: false, desativada_pela_perda: true },
      filtros: { organization_id: ORG, crm_lead_id: LEAD, is_active: true },
    });
  });

  it("missing templates and repeated losses are no-ops", async () => {
    const fakeLocal11 = databaseFake({ desativados: [] });

    const outcomeLocal10 = await desativaRecorrenciaDoNegocio(fakeLocal11.supabase, {
      organizationId: ORG,
      leadId: LEAD,
    });

    expect(outcomeLocal10).toEqual({ estado: "nada_a_desativar" });
  });

  it("UPDATE failure returns falhou without throwing", async () => {
    const fakeLocal12 = databaseFake({ falhaUpdate: { message: "conexão caiu" } });

    const outcomeLocal11 = await desativaRecorrenciaDoNegocio(fakeLocal12.supabase, {
      organizationId: ORG,
      leadId: LEAD,
    });

    expect(outcomeLocal11).toMatchObject({ estado: "falhou" });
  });
});
