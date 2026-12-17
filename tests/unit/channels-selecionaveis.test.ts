import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { listSelectableChannels } from "@/lib/channels/selectable";
import type { DbErrorLike } from "@/lib/channels/archived";

type Answer = { data: Record<string, unknown>[] | null; error: DbErrorLike | null };

interface Builder {
  select(columns: string): Builder;
  eq(column: string, value: string): Builder;
  is(column: string, value: null): Builder;
  in(column: string, values: readonly string[]): Builder;
  order(column: string, opts: { ascending: boolean }): Builder;
  then(resolves: (v: Answer) => unknown): Promise<unknown>;
}

function fakeDb(responses: Answer[]) {
  const calls: string[][] = [];
  let index = 0;

  const build = (): Builder => {
    const trail: string[] = [];
    calls.push(trail);
    const b: Builder = {
      select(columns) {
        trail.push(`select(${columns})`);
        return b;
      },
      eq(column, value) {
        trail.push(`eq(${column}=${value})`);
        return b;
      },
      is(column, value) {
        trail.push(`is(${column}=${String(value)})`);
        return b;
      },
      in(column, values) {
        trail.push(`in(${column}=[${[...values].join("|")}])`);
        return b;
      },
      order(column, opts) {
        trail.push(`order(${column},${opts.ascending ? "asc" : "desc"})`);
        return b;
      },
      then(resolves) {
        const r = responses[Math.min(index, responses.length - 1)];
        index += 1;
        return Promise.resolve(r as Answer).then(resolves);
      },
    };
    return b;
  };

  const db = { from: (table: string) => { void table; return build(); } };
  return { db: db as unknown as SupabaseClient, chamadas: calls };
}

const ROW = {
  id: "canal-1",
  display_name: "Sales",
  status: "WORKING",
  phone_number: "5511999999999",
  waha_session_name: "org_1111_aaa",
};

describe("listSelectableChannels", () => {
  it("only asks for a NON-archived channel, and always from the organization", async () => {
    const { db, chamadas: calls } = fakeDb([{ data: [ROW], error: null }]);

    await listSelectableChannels(db, "org-1");

    const trail = calls[0]?.join(" ") ?? "";
    expect(trail).toContain("eq(organization_id=org-1)");
    expect(trail).toContain("is(archived_at=null)");
  });

  it("database without migration 0106: repeats without the filter instead of returning an empty list", async () => {
    const { db, chamadas: calls } = fakeDb([
      { data: null, error: { code: "42703", message: "column channel_sessions.archived_at does not exist" } },
      { data: [ROW], error: null },
    ]);

    const channels = await listSelectableChannels(db, "org-1");

    expect(channels).toHaveLength(1);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.join(" ")).not.toContain("is(archived_at");
  });

  it("SOBE truth error — empty selector is indistinguishable from 'org without number'", async () => {
    const { db } = fakeDb([{ data: null, error: { code: "42501", message: "permission denied" } }]);

    await expect(listSelectableChannels(db, "org-1")).rejects.toThrow(/permission denied/);
  });

  it("channel without nickname or session (the official one) does not become a blank option", async () => {
    const { db } = fakeDb([
      {
        data: [{ ...ROW, display_name: null, waha_session_name: null }],
        error: null,
      },
      { data: [], error: null },
    ]);

    const channels = await listSelectableChannels(db, "org-1");

    expect(channels[0]?.display_name).toBe("5511999999999");
  });

  it("channel without nickname is NOT named with the transport identifier", async () => {
    const { db } = fakeDb([
      {
        data: [
          {
            ...ROW,
            display_name: null,
            phone_number: null,
            waha_session_name: "org_2dd5e6ea_aaa",
          },
        ],
        error: null,
      },
      { data: [], error: null },
    ]);

    const channels = await listSelectableChannels(db, "org-1");

    expect(channels[0]?.display_name).not.toContain("org_");
    expect(channels[0]?.display_name).toBe("Unnamed number");
  });

  it("voice calling line is not offered as a message channel", async () => {
    const { db, chamadas: calls } = fakeDb([{ data: [ROW], error: null }, { data: [], error: null }]);
    await listSelectableChannels(db, "org-1");

    const query = calls[0]?.join(" ") ?? "";
    expect(query).toContain("in(provider=");
    expect(query).toContain("waha");
    expect(query).not.toContain("wacalls");
  });

  it("the nickname continues to win everything", async () => {
    const { db } = fakeDb([
      {
        data: [{ ...ROW, display_name: "Sales", waha_session_name: "org_x" }],
        error: null,
      },
      { data: [], error: null },
    ]);
    expect((await listSelectableChannels(db, "org-1"))[0]?.display_name).toBe("Sales");
  });
});


const RAIZES_OF_SCREEN = ["app/app", "app/actions", "app/onboarding", "components", "hooks"];


function filesSource(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return filesSource(path);
    return /\.tsx?$/.test(e.name) ? [path] : [];
  });
}

describe("drift: no screen mounts channel query by hand", () => {
  it("every channel selector goes through listSelectableChannels", () => {
    const infratores = RAIZES_OF_SCREEN.flatMap(filesSource).filter((f) =>
      /\.from\(\s*["'`]channel_sessions["'`]\s*\)/.test(readFileSync(f, "utf8")),
    );

    expect(
      infratores,
      "Consulta a channel_sessions escrita à mão numa tela: use listSelectableChannels " +
        "(lib/channels/selectable) — é ela que filtra canal excluído. Foi um select à mão " +
        "por tela que deixou três seletores oferecendo canal arquivado.",
    ).toEqual([]);
  });
});
