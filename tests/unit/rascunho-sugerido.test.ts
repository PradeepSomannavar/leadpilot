import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import {
  consumirRascunho,
  criarRascunho,
  ehUuid,
  JANELA_PADRAO_HORAS,
  lerRascunho,
  TEXTO_MAXIMO,
  urlDoRascunho,
} from "@/lib/inbox/rascunho-sugerido";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const CONV = "aaaaaaaa-1111-4000-8000-000000000001";
const CONV_B = "bbbbbbbb-1111-4000-8000-000000000002";
const DRAFT = "aaaaaaaa-2222-4000-8000-000000000001";
const USER = "aaaaaaaa-3333-4000-8000-000000000003";

type Row = Record<string, unknown>;

interface Filter {
  coluna: string;

  valor: unknown;
}

function home(row: Row, filters: Filter[]): boolean {
  return filters.every((f) => {
    const current = row[f.coluna];
    if (f.valor && typeof f.valor === "object" && "is" in (f.valor as object)) {
      return current === (f.valor as { is: unknown }).is;
    }
    if (f.valor && typeof f.valor === "object" && "gt" in (f.valor as object)) {
      const limit = new Date((f.valor as { gt: string }).gt).getTime();
      return new Date(String(current)).getTime() > limit;
    }
    return current === f.valor;
  });
}


function databaseFake(drafts: Row[], conversations: Row[]) {
  const queries: Array<{ tabela: string; filtros: Filter[] }> = [];

  function builder(table: string) {
    const filters: Filter[] = [];
    let inserts: Row | null = null;
    let updates: Row | null = null;
    const rows = () => (table === "conversation_drafts" ? drafts : conversations);

    const q = {
      select: () => q,
      insert: (v: Row) => {
        inserts = v;
        return q;
      },
      update: (v: Row) => {
        updates = v;
        return q;
      },
      eq: (column: string, value: unknown) => {
        filters.push({ coluna: column, valor: value });
        return q;
      },
      is: (column: string, value: unknown) => {
        filters.push({ coluna: column, valor: { is: value } });
        return q;
      },
      gt: (column: string, value: unknown) => {
        filters.push({ coluna: column, valor: { gt: value } });
        return q;
      },
      maybeSingle: async () => {
        queries.push({ tabela: table, filtros: [...filters] });
        if (inserts) {
          const newValue = { id: `00000000-0000-4000-8000-0000000000${drafts.length + 10}`, ...inserts };
          drafts.push(newValue);
          return { data: { id: newValue.id }, error: null };
        }
        const target = rows().find((l) => home(l, filters)) ?? null;
        if (updates) {
          if (!target) return { data: null, error: null };
          Object.assign(target, updates);
          return { data: { id: target.id }, error: null };
        }
        return { data: target, error: null };
      },
    };
    return q;
  }

  return { cliente: { from: builder } as unknown as SupabaseClient, consultas: queries };
}

const conversation: Row = { id: CONV, organization_id: ORG };
const conversationB: Row = { id: CONV_B, organization_id: ORG_B };

function draft(overrides: Partial<Row> = {}): Row {
  return {
    id: DRAFT,
    organization_id: ORG,
    conversation_id: CONV,
    body: "Sua cobrança venceu hoje.",
    source: "erp",
    consumed_at: null,
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    ...overrides,
  };
}

describe("createDraft — the door to integration", () => {
  it("creates the draft and returns the URL with TWO parameters", async () => {
    const drafts: Row[] = [];
    const { cliente: customer } = databaseFake(drafts, [conversation]);

    const r = await criarRascunho(customer, {
      organizationId: ORG,
      conversationId: CONV,
      texto: "  Sua cobrança venceu hoje.  ",
      origem: "erp",
      apiTokenId: "token-1",
    });

    expect(r).toEqual({ ok: true, draftId: "00000000-0000-4000-8000-000000000010", url: urlDoRascunho(CONV, "00000000-0000-4000-8000-000000000010") });
    expect(urlDoRascunho(CONV, DRAFT)).toBe(`/app/inbox?id=${CONV}&rascunho=${DRAFT}`);

    expect(drafts[0]).toMatchObject({
      organization_id: ORG,
      conversation_id: CONV,
      body: "Sua cobrança venceu hoje.",
      source: "erp",
      created_by_api_token_id: "token-1",
    });
    expect(drafts[0]).not.toHaveProperty("consumed_at");
    expect(drafts[0]).not.toHaveProperty("consumed_by_user_id");
  });

  it("default window of 24 hours, counting from creation", async () => {
    const drafts: Row[] = [];
    const { cliente: customer } = databaseFake(drafts, [conversation]);
    const before = Date.now();

    await criarRascunho(customer, {
      organizationId: ORG,
      conversationId: CONV,
      texto: "oi",
      origem: "erp",
    });

    const expires = new Date(String(drafts[0]!.expires_at)).getTime();
    expect(JANELA_PADRAO_HORAS).toBe(24);
    expect(expires).toBeGreaterThanOrEqual(before + 24 * 3_600_000 - 5_000);
    expect(expires).toBeLessThanOrEqual(before + 24 * 3_600_000 + 5_000);
  });

  it("DO NOT create a draft in another organization's conversation (issue's discretion)", async () => {
    const drafts: Row[] = [];


    const { cliente: customer } = databaseFake(drafts, [conversationB]);

    const r = await criarRascunho(customer, {
      organizationId: ORG,
      conversationId: CONV_B,
      texto: "texto da integração",
      origem: "erp",
    });

    expect(r).toEqual({ ok: false, motivo: "conversa_nao_encontrada" });
    expect(drafts).toHaveLength(0);
  });

  it("refuses empty text, above the ceiling and empty origin WITHOUT touching the bank", async () => {
    const drafts: Row[] = [];
    const { cliente: customer, consultas: queries } = databaseFake(drafts, [conversation]);
    const base = { organizationId: ORG, conversationId: CONV, origem: "erp" };

    expect(await criarRascunho(customer, { ...base, texto: "   " })).toEqual({
      ok: false,
      motivo: "texto_invalido",
    });
    expect(await criarRascunho(customer, { ...base, texto: "x".repeat(TEXTO_MAXIMO + 1) })).toEqual({
      ok: false,
      motivo: "texto_invalido",
    });
    expect(
      await criarRascunho(customer, {
        organizationId: ORG,
        conversationId: CONV,
        texto: "oi",
        origem: "   ",
      }),
    ).toEqual({ ok: false, motivo: "origem_invalida" });

    expect(queries).toHaveLength(0);
    expect(drafts).toHaveLength(0);
    expect(TEXTO_MAXIMO).toBe(4096);
  });
});

describe("readDraft — what the inbox shows", () => {
  const read = (drafts: Row[], conversationId = CONV, draftId = DRAFT) =>
    lerRascunho(databaseFake(drafts, [conversation]).cliente, {
      organizationId: ORG,
      conversationId,
      draftId,
    });

  it("Valid draft becomes suggestion with text and origin", async () => {
    const reading = await read([draft()]);
    expect(reading).toEqual({
      estado: "sugerido",
      draftId: DRAFT,
      conversationId: CONV,
      texto: "Sua cobrança venceu hoje.",
      origem: "erp",
    });
  });

  it("from ANOTHER conversation: refusal, even though they belong to the same organization", async () => {
    expect(await read([draft()], CONV_B)).toEqual({
      estado: "indisponivel",
      motivo: "outra_conversa",
    });
  });

  it("already used: refusal", async () => {
    expect(await read([draft({ consumed_at: new Date().toISOString() })])).toEqual({
      estado: "indisponivel",
      motivo: "usado",
    });
  });

  it("defeated: refusal", async () => {
    expect(
      await read([draft({ expires_at: new Date(Date.now() - 1_000).toISOString() })]),
    ).toEqual({ estado: "indisponivel", motivo: "expirado" });
  });

  it("id does not exist in the organization: not found", async () => {
    expect(await read([])).toEqual({ estado: "indisponivel", motivo: "nao_encontrado" });
  });

  it("draft from ANOTHER organization also becomes not found (RLS + filter)", async () => {

    const ofOtherOrg = [draft({ organization_id: ORG_B })];
    const { cliente: customer } = databaseFake(ofOtherOrg, [conversation]);
    const reading = await lerRascunho(customer, {
      organizationId: ORG,
      conversationId: CONV,
      draftId: DRAFT,
    });
    expect(reading).toEqual({ estado: "indisponivel", motivo: "nao_encontrado" });
  });

  it("Malformed UUID doesn't even reach the bank", async () => {
    const { cliente: customer, consultas: queries } = databaseFake([draft()], [conversation]);
    const reading = await lerRascunho(customer, {
      organizationId: ORG,
      conversationId: "conv-nao-uuid",
      draftId: "'; drop table conversation_drafts; --",
    });
    expect(reading).toEqual({ estado: "indisponivel", motivo: "nao_encontrado" });
    expect(queries).toHaveLength(0);
    expect(ehUuid(DRAFT)).toBe(true);
    expect(ehUuid("abc")).toBe(false);
  });
});

describe("consumeRascunho — the click of those who serve", () => {
  it("mark as used, with who used it, and only in the right conversation", async () => {
    const drafts = [draft()];
    const { cliente: customer } = databaseFake(drafts, [conversation]);

    const consumed = await consumirRascunho(customer, {
      organizationId: ORG,
      conversationId: CONV,
      draftId: DRAFT,
      userId: USER,
    });

    expect(consumed).toBe(true);
    expect(drafts[0]).toMatchObject({ consumed_by_user_id: USER });
    expect(drafts[0]!.consumed_at).not.toBeNull();
  });

  it("second click does not count two uses (save in the UPDATE itself)", async () => {
    const drafts = [draft({ consumed_at: new Date().toISOString() })];
    const before = drafts[0]!.consumed_at;
    const { cliente: customer } = databaseFake(drafts, [conversation]);

    const consumed = await consumirRascunho(customer, {
      organizationId: ORG,
      conversationId: CONV,
      draftId: DRAFT,
      userId: USER,
    });

    expect(consumed).toBe(false);
    expect(drafts[0]!.consumed_at).toBe(before);
  });

  it("Expired draft is not consumed now", async () => {
    const drafts = [draft({ expires_at: new Date(Date.now() - 1_000).toISOString() })];
    const { cliente: customer } = databaseFake(drafts, [conversation]);

    const consumed = await consumirRascunho(customer, {
      organizationId: ORG,
      conversationId: CONV,
      draftId: DRAFT,
      userId: USER,
    });

    expect(consumed).toBe(false);
    expect(drafts[0]!.consumed_at).toBeNull();
  });

  it("does not reach a draft of another conversation or another organization", async () => {
    const drafts = [draft()];
    const { cliente: customer } = databaseFake(drafts, [conversation]);

    expect(
      await consumirRascunho(customer, {
        organizationId: ORG,
        conversationId: CONV_B,
        draftId: DRAFT,
        userId: USER,
      }),
    ).toBe(false);
    expect(
      await consumirRascunho(customer, {
        organizationId: ORG_B,
        conversationId: CONV,
        draftId: DRAFT,
        userId: USER,
      }),
    ).toBe(false);
    expect(drafts[0]!.consumed_at).toBeNull();
  });
});
