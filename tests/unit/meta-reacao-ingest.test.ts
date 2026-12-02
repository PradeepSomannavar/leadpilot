import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rastros = vi.hoisted(() => ({
  rpcs: [] as Array<{ name: string; args: Record<string, unknown> }>,
  inserts: [] as Array<Record<string, unknown>>,
  deletes: [] as Array<Array<[string, unknown]>>,
  avisos: [] as Array<[string, unknown]>,
}));

vi.mock("@/lib/channels/pos-entrada", () => ({
  aplicarEfeitosPosEntrada: async () => undefined,
}));

vi.mock("@/lib/logger", () => ({
  logger: {
    warn: (message: string, details?: unknown) => rastros.avisos.push([message, details]),
    error: () => {},
    info: () => {},
    debug: () => {},
  },
}));

import { ingestMetaReaction } from "@/lib/channels/meta/ingest";
import type { ReactionEvent } from "@/lib/channels/meta/webhook";

const TARGET_ID = "pre-alvo";

interface Row {
  id: string;
  organization_id: string;
  conversation_id: string | null;
  contact_id: string | null;
  external_id: string | null;
  type?: string;
  metadata?: Record<string, unknown>;
  [k: string]: unknown;
}

function byPath(row: Record<string, unknown>, path: string): unknown {
  let current: unknown = row;
  for (const piece of path.split("->")) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[piece.replace(/^>/, "")];
  }
  return current;
}

const TARGET: Partial<Row> = { id: TARGET_ID, external_id: "wamid.ALVO" };

function adminFalse(rows: Array<Partial<Row>>): SupabaseClient {
  const messages: Row[] = rows.map((m, i) => ({
    id: `pre-${i + 1}`,
    organization_id: "org-1",
    conversation_id: "conversa-1",
    contact_id: "contato-1",
    external_id: null,
    ...m,
  }));

  const chainOfFilters = () => {
    const filters: Array<[string, unknown]> = [];
    const match = () =>
      messages.filter((m) =>
        filters.every(([c, v]) => {
          const value = byPath(m as Record<string, unknown>, c);
          return Array.isArray(v) ? v.includes(value) : (value ?? null) === v;
        }),
      );
    const q = {
      casam: match,
      filtros: filters,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return q;
      },
      is: (column: string, value: unknown) => {
        filters.push([column, value]);
        return q;
      },
      in: (column: string, values: unknown[]) => {
        filters.push([column, values]);
        return q;
      },
      like: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: match()[0] ?? null, error: null }),
    };
    return q;
  };

  const query = () => chainOfFilters();

  const from = (table: string) => {
    if (table === "channel_sessions") {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        is: () => chain,
        maybeSingle: async () => ({ data: { id: "sessao-1", organization_id: "org-1" }, error: null }),
      };
      return chain;
    }
    if (table === "messages") {
      return {
        select: () => query(),
        insert: (row: Record<string, unknown>) => ({
          select: () => ({
            async maybeSingle() {
              const externo = row.external_id as string | null;
              const colide =
                externo !== null &&
                messages.some((m) => m.organization_id === row.organization_id && m.external_id === externo);
              if (colide) {
                return {
                  data: null,
                  error: { code: "23505", message: 'duplicate key value violates "messages_org_external_id_unique"' },
                };
              }
              rastros.inserts.push(row);
              const newValue = { id: "reacao-1", ...row } as Row;
              messages.push(newValue);
              return { data: { id: newValue.id }, error: null };
            },
          }),
        }),
        delete: () => {
          const chainLocal = chainOfFilters();
          const chainable = {
            eq(column: string, value: unknown) {
              chainLocal.eq(column, value);
              return chainable;
            },
            then(ok: (v: unknown) => unknown) {
              rastros.deletes.push([...chainLocal.filtros]);
              const alvos = chainLocal.casam();
              for (const row of alvos) messages.splice(messages.indexOf(row), 1);
              return Promise.resolve(ok({ data: alvos.map((l) => ({ id: l.id })), error: null }));
            },
          };
          return chainable;
        },
      };
    }
    throw new Error(`tabela inesperada: ${table}`);
  };

  return {
    from,
    rpc: async (name: string, args: Record<string, unknown>) => {
      rastros.rpcs.push({ name, args });
      return { data: null, error: null };
    },
  } as unknown as SupabaseClient;
}

const EVENT: ReactionEvent = {
  kind: "reaction",
  wabaId: "waba-1",
  phoneNumberId: "phone-1",
  externalId: "wamid.REACAO",
  from: "5511999999999",
  emoji: "👍",
  targetExternalId: "wamid.ALVO",
  sentAt: new Date("2026-10-01T12:00:00.000Z"),
};

beforeEach(() => {
  rastros.rpcs.length = 0;
  rastros.inserts.length = 0;
  rastros.deletes.length = 0;
  rastros.avisos.length = 0;
});

describe("the official channel's reaction becomes a line linked to the target (#2797)", () => {
  it("writes type='reaction' with the pointer, emoji and author in metadata", async () => {
    const outcome = await ingestMetaReaction(adminFalse([TARGET]), EVENT, { organizationId: "org-1" });

    expect(outcome).toMatchObject({ status: "ingested" });
    expect(rastros.inserts).toHaveLength(1);
    expect(rastros.inserts[0]).toMatchObject({
      organization_id: "org-1",
      conversation_id: "conversa-1",
      contact_id: "contato-1",
      type: "reaction",
      direction: "inbound",
      external_id: "wamid.REACAO",
      reply_to_message_id: TARGET_ID,
      metadata: {
        reaction: { emoji: "👍", target_external_id: "wamid.ALVO", author: "5511999999999" },
      },
    });
  });

  it("DOES NOT stamp the conversation: no fn_mark_conversation_message and no post-entry", async () => {
    await ingestMetaReaction(adminFalse([TARGET]), EVENT, { organizationId: "org-1" });

    expect(rastros.rpcs.filter((r) => r.name === "fn_mark_conversation_message")).toEqual([]);
  });

  it("target outside CRM: discarded, without any line and with the reason in the outcome", async () => {
    const outcome = await ingestMetaReaction(adminFalse([]), EVENT, { organizationId: "org-1" });

    expect(outcome).toMatchObject({ status: "ignored", reason: "reacao_sem_alvo" });
    expect(rastros.inserts).toEqual([]);
    expect(rastros.avisos.length, "o descarte não deixou rastro no log").toBeGreaterThan(0);
  });

  it("empty emoji (reaction removed): deletes the previous one from the SAME author and does not insert", async () => {


    const admin = adminFalse([
      TARGET,
      {
        id: "reacao-antiga",
        type: "reaction",
        external_id: "wamid.REACAO_ANTIGA",
        reply_to_message_id: TARGET_ID,
        metadata: { reaction: { emoji: "👍", target_external_id: "wamid.ALVO", author: "5511999999999" } },
      },
    ]);

    const outcome = await ingestMetaReaction(admin, { ...EVENT, emoji: null, externalId: "wamid.REMOCAO" }, {
      organizationId: "org-1",
    });

    expect(outcome).toMatchObject({ status: "ingested" });
    expect(rastros.inserts, "a remoção virou linha nova").toEqual([]);
    expect(rastros.deletes, "a reação anterior não foi apagada").toHaveLength(1);

    expect(rastros.deletes[0]).toEqual(
      expect.arrayContaining([
        ["organization_id", "org-1"],
        ["type", "reaction"],
        ["reply_to_message_id", TARGET_ID],
        ["metadata->reaction->>author", "5511999999999"],
      ]),
    );
  });

  it("re-delivery of the Goal: the same reaction does not become two lines", async () => {
    const admin = adminFalse([TARGET]);

    const first = await ingestMetaReaction(admin, EVENT, { organizationId: "org-1" });
    const second = await ingestMetaReaction(admin, EVENT, { organizationId: "org-1" });

    expect(first).toMatchObject({ status: "ingested" });
    expect(second).toMatchObject({ status: "duplicate" });
    expect(rastros.inserts).toHaveLength(1);
  });
});
