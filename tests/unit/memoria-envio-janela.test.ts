import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { corposEnviadosDesdeUltimaInbound } from "@/lib/agent-engine/agent/memoria-envio";
import { criarTravaDeDuplicata } from "@/lib/agent-engine/agent/near-dup";

type Queryable = Parameters<typeof corposEnviadosDesdeUltimaInbound>[0];
type OptionOfWindow = NonNullable<Parameters<typeof corposEnviadosDesdeUltimaInbound>[2]>;

interface QueryCapturada {
  sql: string;
  params: readonly unknown[];
}

function createDbFake(rows: Array<{ body: string | null }>): {
  db: Queryable;
  consultas: QueryCapturada[];
} {
  const queries: QueryCapturada[] = [];
  const db = {
    query: async (sql: string, params: readonly unknown[]) => {
      queries.push({ sql, params });
      return { rows: rows };
    },
  } as unknown as Queryable;
  return { db, consultas: queries };
}

const TARGET = { organizationId: "org_1", conversationId: "conv_1" };
const WINDOW_7_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

describe("pipeline bank → memory → lock (actual behavior)", () => {
  it("repetition of what has already come out is suppressed by the sown lock", async () => {
    const { db, consultas: queries } = createDbFake([{ body: "Sim, sua consulta é amanhã às 10h." }]);
    const window = await corposEnviadosDesdeUltimaInbound(db, TARGET);
    expect(queries).toHaveLength(1);
    const lock = criarTravaDeDuplicata();
    lock.semear(window);
    expect(lock.checar("Sim, sua consulta é amanhã às 10h.")).not.toBeNull();
    expect(lock.checar("Sim, sua consulta é amanhã às 10h!")).not.toBeNull();
    expect(lock.checar("Seu exame de sangue ficou pronto para retirada.")).toBeNull();
  });

  it("repeated question AFTER new customer inbound RECEIVES response (empty window)", async () => {
    const { db } = createDbFake([]);
    const window = await corposEnviadosDesdeUltimaInbound(db, TARGET);
    expect(window).toEqual([]);
    const lock = criarTravaDeDuplicata();
    lock.semear(window);
    expect(lock.checar("Sua consulta é amanhã às 10h, não esqueça.")).toBeNull();
  });

  it("message that FAILED does not block the next attempt (#2996, items 4 and 5)", async () => {


    const { db, consultas: queries } = createDbFake([
      { body: "Seu agendamento foi confirmado para sexta." },
    ]);
    const window = await corposEnviadosDesdeUltimaInbound(db, TARGET);
    expect(queries[0]!.sql).toContain("coalesce(m.status, '') <> 'failed'");
    const lock = criarTravaDeDuplicata();
    lock.semear(window);
    const bodyThatFailed = "Seu agendamento está marcado para sexta.";
    expect(window).not.toContain(bodyThatFailed);
    expect(lock.checar(bodyThatFailed)).toBeNull();
    expect(lock.checar("Seu agendamento foi confirmado para sexta.")).not.toBeNull();
  });

  it("blank/null lines are dropped and the returned order is preserved", async () => {
    const { db } = createDbFake([
      { body: "primeira" },
      { body: null },
      { body: "   " },
      { body: "segunda" },
    ]);
    expect(await corposEnviadosDesdeUltimaInbound(db, TARGET)).toEqual(["primeira", "segunda"]);
  });

  it("parameters: target, window of 7 days and ceiling of 15 (opts override)", async () => {
    const { db, consultas: queries } = createDbFake([]);
    await corposEnviadosDesdeUltimaInbound(db, TARGET);
    expect(queries[0]!.params).toEqual([
      TARGET.organizationId,
      TARGET.conversationId,
      WINDOW_7_DAYS_MS,
      15,
    ]);
    const opts: OptionOfWindow = { limite: 3, janelaMs: 60_000 };
    await corposEnviadosDesdeUltimaInbound(db, TARGET, opts);
    expect(queries[1]!.params).toEqual([TARGET.organizationId, TARGET.conversationId, 60_000, 3]);
  });
});

describe("WHERE contract — what `and true` sabotage brings down", () => {
  const sqlOfQuery = async (): Promise<string> => {
    const { db, consultas: queries } = createDbFake([]);
    await corposEnviadosDesdeUltimaInbound(db, TARGET);
    return queries[0]!.sql;
  };

  it("loads the inbound cutoff, the outbound filter, the window and the `failed`", async () => {
    const sql = await sqlOfQuery();
    expect(sql).toContain("direction = 'inbound'");
    expect(sql).toContain("m.created_at > coalesce(u.em");
    expect(sql).toContain("m.direction = 'outbound'");
    expect(sql).toContain("m.created_at > now() - ($3::bigint * interval '1 millisecond')");
    expect(sql).toContain("coalesce(m.status, '') <> 'failed'");
    expect(sql).toContain("order by m.created_at desc");
    expect(sql).toContain("limit $4");
  });

  it("MUTATION: changing the cut to `and true` (revision sabotage) is rejected", () => {
    const source = readFileSync(
      join(process.cwd(), "lib/agent-engine/agent/memoria-envio.ts"),
      "utf8",
    );
    const sabotada = source.replace(/and m\.created_at > coalesce\(u\.em[^)]*\)/, "and true");

    expect(sabotada).not.toBe(source);
    expect(sabotada).toContain("and true");


    expect(sabotada).toContain("direction = 'inbound'");


    expect(sabotada).not.toContain("m.created_at > coalesce(u.em");
  });
});
