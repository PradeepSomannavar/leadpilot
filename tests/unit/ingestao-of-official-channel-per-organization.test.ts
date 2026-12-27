import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { ingestMetaInbound } from "@/lib/channels/meta/ingest";
import type { InboundMessageEvent } from "@/lib/channels/meta/webhook";

const EVENT: InboundMessageEvent = {
  kind: "inbound_message",
  wabaId: "waba-1",
  phoneNumberId: "111",
  externalId: "wamid.TESTE236",
  from: "5531998966398",
  profileName: "Client",
  sentAt: new Date("2026-08-20T12:00:00.000Z"),
  type: "text",
  text: "oi",


  media: null,
};

interface Query {
  tabela: string;
  filtros: Record<string, unknown>;
}

type Answer = { data: unknown; error: { code: string; message: string } | null };

function adminFalse(responder: (filters: Record<string, unknown>) => Answer) {
  const queries: Query[] = [];
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const target: Record<string, unknown> = {
      select: () => target,
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return target;
      },
      is: (column: string, value: unknown) => {
        filters[column] = value;
        return target;
      },
      in: (column: string, value: unknown) => {
        filters[column] = value;
        return target;
      },
      limit: () => target,
      insert: () => target,
      maybeSingle: async () => {
        queries.push({ tabela: table, filtros: filters });
        return responder(filters);
      },
    };
    return target;
  };
  return {
    consultas: queries,
    client: { from, rpc: async () => ({ data: null, error: null }) } as unknown as SupabaseClient,
  };
}

const EMPTY: Answer = { data: null, error: null };

const ORG_DO_TOKEN = "11111111-0000-4000-8000-000000000001";

describe("ingestion from official channel — organization comes from token", () => {
  it("searches for the session by ORGANIZATION and number, and only among active ones", () => {
    const { client, consultas: queries } = adminFalse(() => EMPTY);
    return ingestMetaInbound(client, EVENT, { organizationId: ORG_DO_TOKEN }).then(() => {
      expect(queries[0]?.tabela).toBe("channel_sessions");
      expect(queries[0]?.filtros).toEqual({
        organization_id: ORG_DO_TOKEN,
        meta_phone_number_id: "111",
        archived_at: null,
      });
    });
  });

  it("number that the organization does not manage is no_session — and nothing is recorded", async () => {
    const { client, consultas: queries } = adminFalse(() => EMPTY);
    const r = await ingestMetaInbound(client, EVENT, { organizationId: ORG_DO_TOKEN });
    expect(r).toEqual({ status: "no_session" });

    expect(queries.map((c) => c.tabela)).toEqual(["channel_sessions"]);
  });

  it("query that FAILS becomes `failed` with the reason, never `no_session`", async () => {
    const { client, consultas: queries } = adminFalse(() => ({
      data: null,
      error: { code: "PGRST116", message: "Results contain 2 rows, ... requires 1 row" },
    }));
    const r = await ingestMetaInbound(client, EVENT, { organizationId: ORG_DO_TOKEN });
    expect(r.status).toBe("failed");
    expect(r.status === "failed" && r.reason).toContain("PGRST116");
    expect(queries.map((c) => c.tabela)).toEqual(["channel_sessions"]);
  });

  it("42703 (clone without migration 0106) is NOT a failure: repeats without the cut", async () => {
    const { client, consultas: queries } = adminFalse((filters) =>
      "archived_at" in filters
        ? {
            data: null,
            error: {
              code: "42703",
              message: "column channel_sessions_1.archived_at does not exist",
            },
          }
        : EMPTY,
    );
    const r = await ingestMetaInbound(client, EVENT, { organizationId: ORG_DO_TOKEN });
    expect(r).toEqual({ status: "no_session" });
    expect(queries).toHaveLength(2);
    expect(queries[1]?.filtros).toEqual({
      organization_id: ORG_DO_TOKEN,
      meta_phone_number_id: "111",
    });
  });
});
