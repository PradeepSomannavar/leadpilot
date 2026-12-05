import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import {
  syncEventLogLoopNotice,
  DEGRADED_EVENT_LOG_LOOP_TITLE,
} from "@/lib/event-log/aviso-do-laco";

type Filter = [string, unknown];
type Row = Record<string, unknown>;

function chain<T>(value: T, filters: Filter[]) {
  const q = {
    eq(column: string, valueDoFilter: unknown) {
      filters.push([column, valueDoFilter]);
      return q;
    },
    then(resolve: (value: T) => unknown) {
      return Promise.resolve(value).then(resolve);
    },
  };
  return q;
}

function fakeAdmin(existing: string[] = []) {
  const inserted: Row[] = [];
  const updates: Row[] = [];
  const filtersOfUpdate: Filter[] = [];
  const filtersOfSelect: Filter[] = [];

  const client = {
    from(table: string) {
      if (table === "organizations") {
        return {
          select: async () => ({ data: [{ id: "org-a" }, { id: "org-b" }], error: null }),
        };
      }
      if (table === "agent_inbox_items") {
        return {
          select: () =>
            chain(
              { data: existing.map((organization_id) => ({ organization_id })), error: null },
              filtersOfSelect,
            ),
          insert: async (rows: Row[]) => {
            inserted.push(...rows);
            return { error: null };
          },
          update: (patch: Row) => {
            updates.push(patch);
            return chain({ error: null }, filtersOfUpdate);
          },
        };
      }
      throw new Error(`tabela inesperada: ${table}`);
    },
  };

  return {
    admin: client as unknown as SupabaseClient,
    inseridos: inserted,
    updates,
    filtrosDeUpdate: filtersOfUpdate,
    filtrosDeSelect: filtersOfSelect,
  };
}

const log = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
} as unknown as Parameters<typeof syncEventLogLoopNotice>[2];

describe("event_log quick loop — visible feedback", () => {
  it("only open the missing notice, without duplicating the organization already notified", async () => {
    const f = fakeAdmin(["org-a"]);

    await syncEventLogLoopNotice(f.admin, "degradado", log);

    expect(f.inseridos).toEqual([
      expect.objectContaining({
        organization_id: "org-b",
        kind: "other",
        severity: "warn",
        title: DEGRADED_EVENT_LOG_LOOP_TITLE,
        ref_kind: null,
        ref_id: null,
      }),
    ]);
    expect(f.filtrosDeSelect).toEqual(
      expect.arrayContaining([
        ["kind", "other"],
        ["title", DEGRADED_EVENT_LOG_LOOP_TITLE],
        ["status", "open"],
      ]),
    );
  });

  it("resolves the incident on the next healthy boot", async () => {
    const f = fakeAdmin();

    await syncEventLogLoopNotice(f.admin, "saudavel", log);

    expect(f.updates).toHaveLength(1);
    expect(f.updates[0]).toMatchObject({ status: "resolved", resolved_at: expect.any(String) });
    expect(f.filtrosDeUpdate).toEqual([
      ["kind", "other"],
      ["title", DEGRADED_EVENT_LOG_LOOP_TITLE],
      ["status", "open"],
    ]);
  });

  it("Central off-air becomes `warn`, never `error` — the #604 gate requires zero error with the deps loaded", async () => {
    const withoutDatabase = {
      from() {
        throw new Error("fetch failed");
      },
    } as unknown as SupabaseClient;
    const l = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    await syncEventLogLoopNotice(withoutDatabase, "saudavel", l as unknown as typeof log);

    expect(l.error).not.toHaveBeenCalled();
    expect(l.warn).toHaveBeenCalledWith(
      expect.stringContaining("falhei ao sincronizar o aviso"),
      expect.objectContaining({ error: "fetch failed" }),
    );
  });
});
