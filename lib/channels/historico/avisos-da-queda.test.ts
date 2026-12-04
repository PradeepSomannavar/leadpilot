import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";

import {
  avisarClienteSemResposta,
  avisarResumoDaRecuperacao,
  fecharAvisosDeClienteRespondido,
  fecharResumoDaRecuperacao,
  type MotivoDoResumo,
} from "./avisos-da-queda";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const CONVERSATION_A = "33333333-3333-4333-8333-333333333333";
const CONVERSATION_B = "44444444-4444-4444-8444-444444444444";
const CONTACT = "55555555-5555-4555-8555-555555555555";

type Row = Record<string, unknown>;
interface ErrorOfDatabase {
  code?: string;
  message: string;
}
interface Result {
  data: Row[] | null;
  error: ErrorOfDatabase | null;
}
interface Call {
  tabela: string;
  op: "select" | "insert" | "update";
  filtros: Array<[string, "eq" | "gt", unknown]>;
  linha?: Row;
  patch?: Row;
}
interface Options {
  tabelas?: Record<string, Row[]>;
  unicos?: Record<string, { colunas: string[]; quando: (l: Row) => boolean }>;
  falha?: ErrorOfDatabase;
  lanca?: boolean;
}

interface Constructor {
  select(columns?: string): Constructor;
  eq(column: string, value: unknown): Constructor;
  gt(columnLocal: string, valueLocal: unknown): Constructor;
  order(columnLocal2: string): Constructor;
  limit(n: number): Constructor;
  range(of: number, until: number): Constructor;
  insert(row: Row): Constructor;
  update(patch: Row): Constructor;
  then<T1 = Result, T2 = never>(
    ok?: ((v: Result) => T1) | null,
    ko?: ((e: unknown) => T2) | null,
  ): Promise<T1 | T2>;
}

function fakeAdmin(opts: Options = {}) {
  const tables: Record<string, Row[]> = opts.tabelas ?? {};
  const calls: Call[] = [];
  let sequence = 0;

  const rowsOf = (table: string): Row[] => (tables[table] ??= []);
  const matches = (l: Row, filters: Call["filtros"]) =>
    filters.every(([columnLocal3, op, valueLocal2]) =>
      op === "eq" ? l[columnLocal3] === valueLocal2 : String(l[columnLocal3]) > String(valueLocal2),
    );
  const copy = (l: Row) => ({ ...l });

  const admin = {
    from(tableLocal: string): Constructor {
      const call: Call = { tabela: tableLocal, op: "select", filtros: [] };
      let limitLocal: number | undefined;
      let startOfBanner = 0;
      let orderLocal: string | undefined;

      const execute = (): Result => {
        if (opts.lanca) throw new Error("conexão caiu");
        if (opts.falha) return { data: null, error: opts.falha };
        const rows = rowsOf(tableLocal);

        if (call.op === "insert") {
          const newLocal = call.linha ?? {};
          const unique = opts.unicos?.[tableLocal];
          if (
            unique &&
            unique.quando(newLocal) &&
            rows.some((l) => unique.quando(l) && unique.colunas.every((c) => l[c] === newLocal[c]))
          ) {
            return { data: null, error: { code: "23505", message: "duplicate key value" } };
          }
          sequence += 1;
          const stored = { id: `linha-${sequence}`, ...newLocal };
          rows.push(stored);
          return { data: [copy(stored)], error: null };
        }

        if (call.op === "update") {
          const target = rows.filter((l) => matches(l, call.filtros));
          for (const l of target) Object.assign(l, call.patch ?? {});
          return { data: target.map(copy), error: null };
        }

        let matchesLocal = rows.filter((l) => matches(l, call.filtros));
        const columnLocal4 = orderLocal;
        if (columnLocal4) matchesLocal = [...matchesLocal].sort((a, b) => String(a[columnLocal4]).localeCompare(String(b[columnLocal4])));
        if (limitLocal !== undefined) matchesLocal = matchesLocal.slice(startOfBanner, startOfBanner + limitLocal);
        return { data: matchesLocal.map(copy), error: null };
      };

      const constructor: Constructor = {
        select() {
          return constructor;
        },
        eq(columnLocal5, valueLocal3) {
          call.filtros.push([columnLocal5, "eq", valueLocal3]);
          return constructor;
        },
        gt(columnLocal6, valueLocal4) {
          call.filtros.push([columnLocal6, "gt", valueLocal4]);
          return constructor;
        },
        order(columnLocal7) {
          if (orderLocal === undefined) orderLocal = columnLocal7;
          return constructor;
        },
        range(ofLocal, untilLocal) {
          startOfBanner = ofLocal;
          limitLocal = untilLocal - ofLocal + 1;
          return constructor;
        },
        limit(n) {
          limitLocal = n;
          return constructor;
        },
        insert(rowLocal) {
          call.op = "insert";
          call.linha = rowLocal;
          return constructor;
        },
        update(patch) {
          call.op = "update";
          call.patch = patch;
          return constructor;
        },
        then(ok, ko) {
          calls.push({ ...call, filtros: [...call.filtros] });
          let result: Result;
          try {
            result = execute();
          } catch (err) {
            return Promise.reject(err).then(ok as never, ko as never) as never;
          }
          return Promise.resolve(result).then(ok as never, ko as never) as never;
        },
      };
      return constructor;
    },
  };

  return {
    admin: admin as unknown as SupabaseClient,
    chamadas: calls,
    tabela: (name: string) => rowsOf(name),
  };
}

const UNIQUE_ITEMS = {
  agent_inbox_items: {
    colunas: ["organization_id", "kind", "ref_id"],
    quando: (l: Row) => l.status === "open",
  },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Recovery summary: one open per connection", () => {
  it("The first call inserts; a second rejected by the index UPDATES the open item", async () => {
    const fake = fakeAdmin({ tabelas: {}, unicos: UNIQUE_ITEMS });
    const args = {
      organizationId: ORG,
      channelSessionId: CHANNEL,
      motivo: "concluida" as const,
      conversas: 2,
      desde: "2026-10-27T10:00:00.000Z",
      ate: "2026-10-27T13:00:00.000Z",
    };

    await avisarResumoDaRecuperacao(fake.admin, { ...args, mensagens: 5 });
    await avisarResumoDaRecuperacao(fake.admin, { ...args, mensagens: 9, conversas: 4 });

    const openItems = fake.tabela("agent_inbox_items").filter((l) => l.kind === "recuperacao_da_queda");
    expect(openItems).toHaveLength(1);
    expect(openItems[0]!.body).toContain("We recovered 9 messages from 4 conversations from the period the number was down (10/27/26, 7:00 AM to");
    const inserts = fake.chamadas.filter((c) => c.op === "insert");
    const updates = fake.chamadas.filter((c) => c.op === "update");
    expect(inserts).toHaveLength(2);
    expect(updates).toHaveLength(1);
    expect(updates[0]!.filtros).toEqual(
      expect.arrayContaining([
        ["organization_id", "eq", ORG],
        ["kind", "eq", "recuperacao_da_queda"],
        ["ref_id", "eq", CHANNEL],
        ["status", "eq", "open"],
      ]),
    );
  });

  it("Closing resolves only this connection's open summary with resolution time", async () => {
    const fake = fakeAdmin({
      tabelas: {
        agent_inbox_items: [
          { id: "r-1", organization_id: ORG, kind: "recuperacao_da_queda", ref_id: CHANNEL, status: "open" },
          { id: "r-2", organization_id: ORG, kind: "recuperacao_da_queda", ref_id: "outra-conexao", status: "open" },
        ],
      },
      unicos: UNIQUE_ITEMS,
    });

    await fecharResumoDaRecuperacao(fake.admin, { organizationId: ORG, channelSessionId: CHANNEL });

    const rowsLocal = fake.tabela("agent_inbox_items");
    expect(rowsLocal.find((l) => l.id === "r-1")).toMatchObject({ status: "resolved" });
    expect(rowsLocal.find((l) => l.id === "r-1")!.resolved_at).toEqual(expect.any(String));
    expect(rowsLocal.find((l) => l.id === "r-2")).toMatchObject({ status: "open" });
  });
});

describe("Summary text by reason", () => {
  async function bodyOf(reason: MotivoDoResumo, extra: Partial<Parameters<typeof avisarResumoDaRecuperacao>[1]> = {}) {
    const fake = fakeAdmin({ unicos: UNIQUE_ITEMS });
    await avisarResumoDaRecuperacao(fake.admin, {
      organizationId: ORG,
      channelSessionId: CHANNEL,
      motivo: reason,
      ...extra,
    });
    return fake.tabela("agent_inbox_items")[0];
  }

  it("Completed: recovered messages, conversations and period in the installation timezone", async () => {
    const rowLocal2 = await bodyOf("concluida", {
      mensagens: 12,
      conversas: 3,
      desde: "2026-10-27T10:00:00.000Z",
      ate: "2026-10-28T10:00:00.000Z",
    });
    expect(rowLocal2!.body).toMatch(
      /^Recuperamos 12 mensagens de 3 conversas do período em que o número ficou fora \(27\/10\/\d{2,4}[,\s  ]+07:00 a 28\/10\/\d{2,4}[,\s  ]+07:00\)\.$/,
    );
    expect(rowLocal2!.title).toBe("Conversations from the outage recovered");
  });

  it("Error: states the stop, summarized reason and Connections shortcut", async () => {
    const rowLocal3 = await bodyOf("erro", { erro: "canal desconectado no meio da leitura" });
    expect(rowLocal3!.body).toBe(
      "The recovery of conversations from the outage stopped: canal desconectado no meio da leitura. See Connections.",
    );
    expect(rowLocal3!.title).toBe("The recovery of conversations from the outage stopped");
  });

  it("Changed number: explains why the other device was not imported", async () => {
    const rowLocal4 = await bodyOf("numero_mudou");
    expect(rowLocal4!.body).toBe(
      "The connection's number changed on reconnection. The conversations from the downtime weren't recovered, so as not to bring in messages from another device.",
    );
  });

  it("Unconfirmed number: reports inability to confirm the number", async () => {
    const rowLocal5 = await bodyOf("numero_nao_confirmado");
    expect(rowLocal5!.body).toBe(
      "We couldn't confirm the connection's number after it came back. The conversations from the downtime weren't recovered.",
    );
  });

  it("Disabled history: names the store-history button", async () => {
    const rowLocal6 = await bodyOf("acervo_desligado");
    expect(rowLocal6!.body).toBe(
      "The connection came back, but \"Keep history\" is turned off on it: there's no way to recover the conversations from the downtime.",
    );
  });

  it("Completion without messages creates no notice because no administrator action is needed", async () => {
    const fake = fakeAdmin({ unicos: UNIQUE_ITEMS });
    await avisarResumoDaRecuperacao(fake.admin, {
      organizationId: ORG,
      channelSessionId: CHANNEL,
      motivo: "concluida",
      mensagens: 0,
      conversas: 0,
    });
    expect(fake.chamadas.filter((c) => c.op === "insert")).toHaveLength(0);
  });
});

describe("Unanswered-customer notice", () => {
  it("23505 for an existing notice neither throws nor logs an error", async () => {
    const notice = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const fake = fakeAdmin({ unicos: UNIQUE_ITEMS });
    const args = { organizationId: ORG, conversationId: CONVERSATION_A, contactId: CONTACT };

    await expect(avisarClienteSemResposta(fake.admin, args)).resolves.toBeUndefined();
    await expect(avisarClienteSemResposta(fake.admin, args)).resolves.toBeUndefined();

    const openItemsLocal = fake.tabela("agent_inbox_items").filter((l) => l.kind === "cliente_sem_resposta_na_queda");
    expect(openItemsLocal).toHaveLength(1);
    expect(openItemsLocal[0]).toMatchObject({ ref_kind: "conversation", ref_id: CONVERSATION_A, status: "open" });
    expect(notice).not.toHaveBeenCalled();
  });
});

describe("Close notices for customers already answered", () => {
  it("Replies AFTER a notice close it; earlier replies do not; always filters organization", async () => {
    const openIn = "2026-10-27T10:00:00.000Z";
    const fake = fakeAdmin({
      tabelas: {
        agent_inbox_items: [
          { id: "aviso-a", organization_id: ORG, kind: "cliente_sem_resposta_na_queda", ref_id: CONVERSATION_A, status: "open", created_at: openIn },
          { id: "aviso-b", organization_id: ORG, kind: "cliente_sem_resposta_na_queda", ref_id: CONVERSATION_B, status: "open", created_at: openIn },
          { id: "aviso-x", organization_id: OTHER_ORG, kind: "cliente_sem_resposta_na_queda", ref_id: CONVERSATION_A, status: "open", created_at: openIn },
        ],
        messages: [
          { id: "m-1", organization_id: ORG, conversation_id: CONVERSATION_A, direction: "outbound", created_at: "2026-10-27T11:00:00.000Z" },
          { id: "m-2", organization_id: ORG, conversation_id: CONVERSATION_B, direction: "outbound", created_at: "2026-10-27T09:00:00.000Z" },
          { id: "m-3", organization_id: OTHER_ORG, conversation_id: CONVERSATION_B, direction: "outbound", created_at: "2026-10-27T12:00:00.000Z" },
        ],
      },
      unicos: UNIQUE_ITEMS,
    });

    const closed = await fecharAvisosDeClienteRespondido(fake.admin, ORG);

    expect(closed).toBe(1);
    const rowsLocal2 = fake.tabela("agent_inbox_items");
    expect(rowsLocal2.find((l) => l.id === "aviso-a")).toMatchObject({ status: "resolved" });
    expect(rowsLocal2.find((l) => l.id === "aviso-b")).toMatchObject({ status: "open" });
    expect(rowsLocal2.find((l) => l.id === "aviso-x")).toMatchObject({ status: "open" });

    const queries = fake.chamadas.filter((c) => c.op === "select");
    expect(queries.length).toBeGreaterThan(0);
    for (const c of queries) {
      expect(c.filtros).toContainEqual(["organization_id", "eq", ORG]);
    }
    const queryOfMessages = queries.filter((c) => c.tabela === "messages");
    expect(queryOfMessages.length).toBeGreaterThan(0);
    for (const c of queryOfMessages) {
      expect(c.filtros).toContainEqual(["created_at", "gt", openIn]);
    }
  });
});

describe("Write failure does not throw", () => {
  it("Database errors in any of four functions resolve, log and return 0 for counts", async () => {
    const noticeLocal = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const fake = fakeAdmin({ falha: { code: "42501", message: "permission denied" }, unicos: UNIQUE_ITEMS });
    const args = { organizationId: ORG, channelSessionId: CHANNEL, conversationId: CONVERSATION_A, contactId: CONTACT };

    await expect(
      avisarResumoDaRecuperacao(fake.admin, { ...args, motivo: "erro", erro: "x" }),
    ).resolves.toBeUndefined();
    await expect(fecharResumoDaRecuperacao(fake.admin, args)).resolves.toBeUndefined();
    await expect(avisarClienteSemResposta(fake.admin, args)).resolves.toBeUndefined();
    await expect(fecharAvisosDeClienteRespondido(fake.admin, ORG)).resolves.toBe(0);

    expect(noticeLocal).toHaveBeenCalled();
  });

  it("An exception during the call, such as disconnection, also does not throw", async () => {
    const noticeLocal2 = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const fake = fakeAdmin({ lanca: true, unicos: UNIQUE_ITEMS });
    const args = { organizationId: ORG, channelSessionId: CHANNEL, conversationId: CONVERSATION_A, contactId: CONTACT };

    await expect(
      avisarResumoDaRecuperacao(fake.admin, { ...args, motivo: "numero_mudou" }),
    ).resolves.toBeUndefined();
    await expect(avisarClienteSemResposta(fake.admin, args)).resolves.toBeUndefined();
    await expect(fecharAvisosDeClienteRespondido(fake.admin, ORG)).resolves.toBe(0);
    expect(noticeLocal2).toHaveBeenCalled();
  });
});
