import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SQL = readFileSync(join(process.cwd(), "supabase/baseline.sql"), "utf8");


const WORDS_OF_TYPE = new Set(
  ("uuid text jsonb json boolean bool integer int int4 int8 bigint smallint numeric real double precision " +
    "timestamp timestamptz with without time zone date interval bytea character varying varchar vector citext " +
    "inet record void anyelement trigger tsvector oid name regclass xml money float float8 serial array")
    .split(" "),
);

const ALIAS: Record<string, string> = {
  int: "integer",
  int4: "integer",
  int8: "bigint",
  bool: "boolean",
  timestamptz: "timestamp with time zone",
  varchar: "character varying",
  float8: "double precision",
};

export function assinatura(name: string, args: string): string {
  const types = args
    .replace(/"/g, " ")
    .split(",")
    .map((arg) => {
      const toks = arg.trim().split(/\s+/).filter(Boolean);
      while (toks.length > 1 && !WORDS_OF_TYPE.has(toks[0]!.toLowerCase())) toks.shift();
      if (toks.length > 1 && ["in", "out", "inout", "variadic"].includes(toks[0]!.toLowerCase())) toks.shift();
      const t = toks.join(" ").toLowerCase().replace(/\s*\(\s*\d+(\s*,\s*\d+)?\s*\)/, "");
      return ALIAS[t] ?? t;
    })
    .filter(Boolean);
  return `${name.toLowerCase()}(${types.join(", ")})`;
}

interface Event {
  pos: number;
  tipo: "grant" | "revoke";
  funcao: string;
  papeis: string[];
}

const ROLES_OF_CUSTOMER = ["anon", "authenticated"];

function events(sql: string): Event[] {
  const achados: Event[] = [];
  const forms: Array<[Event["tipo"], RegExp]> = [
    [
      "grant",
      /grant\s+(?:all|execute)[^;]*?\s+on\s+function\s+(?:"?public"?\.)?"?([a-z0-9_]+)"?\s*\(([^)]*)\)\s*to\s+([^;]+);/gis,
    ],
    [
      "revoke",
      /revoke\s+(?:all|execute)[^;]*?\s+on\s+function\s+(?:"?public"?\.)?"?([a-z0-9_]+)"?\s*\(([^)]*)\)\s*from\s+([^;]+);/gis,
    ],
  ];
  for (const [type, rx] of forms) {
    for (const m of sql.matchAll(rx)) {
      achados.push({
        pos: m.index!,
        tipo: type,
        funcao: assinatura(m[1]!, m[2]!),
        papeis: m[3]!.split(",").map((p) => p.trim().replace(/"/g, "").toLowerCase()),
      });
    }
  }
  return achados.sort((a, b) => a.pos - b.pos);
}

const rowOf = (sql: string, post: number) => sql.slice(0, post).split("\n").length;


function startOfAppendix(sql: string): number {
  const m = /^-- ---- .* \(migration \d+\) ----/m.exec(sql);
  if (!m) throw new Error("fronteira corpo/apêndice não encontrada");
  return m.index!;
}


export function reconcessoesDoCorpo(sql: string): string[] {
  const body = startOfAppendix(sql);
  const grantedIn = new Map<string, number>();
  const reaberturas: Array<[string, number, number]> = [];
  for (const e of events(sql)) {
    for (const role of e.papeis) {
      if (!ROLES_OF_CUSTOMER.includes(role)) continue;
      const key = `${e.funcao} -> ${role}`;
      if (e.tipo === "grant") grantedIn.set(key, e.pos);
      else {
        const grant = grantedIn.get(key);
        if (grant !== undefined) reaberturas.push([key, grant, e.pos]);
        grantedIn.delete(key);
      }
    }
  }
  return reaberturas
    .filter(([key, grant]) => grant < body && !grantedIn.has(key))
    .map(
      ([key, grant, revoke]) =>
        `${key}: GRANT na linha ${rowOf(sql, grant)} (corpo), REVOKE na ${rowOf(sql, revoke)}`,
    );
}


const SINTETICO = `
GRANT ALL ON FUNCTION "public"."fn_reaberta"("p_org_id" "uuid", "p_quando" "timestamp with time zone") TO "anon";
GRANT ALL ON FUNCTION "public"."fn_so_service"("p_id" "uuid") TO "service_role";
GRANT ALL ON FUNCTION "public"."fn_fica_aberta"("p_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."fn_reconcedida"("p_id" "uuid") TO "authenticated";

-- ---- apêndice (migration 9999) ----
revoke execute on function public.fn_reaberta(uuid, timestamp with time zone) from public, anon;
revoke execute on function public.fn_reconcedida(uuid) from authenticated;
grant execute on function public.fn_reconcedida(uuid) to authenticated;
`;

describe("the instrument, against the forms of the file", () => {
  it("signature ignores argument name, quotes, and type aliases", () => {


    expect(assinatura("fn_x", '"p_org_id" "uuid", "p_quando" "timestamptz"')).toBe(
      "fn_x(uuid, timestamp with time zone)",
    );
    expect(assinatura("fn_x", "uuid, timestamptz")).toBe("fn_x(uuid, timestamp with time zone)");
    expect(assinatura("fn_x", '"p_txt" "character varying"(120)')).toBe("fn_x(character varying)");
  });

  it("finds the grant of the body that the appendix revokes, and spares those that are not defect", () => {
    const achados = reconcessoesDoCorpo(SINTETICO);
    expect(achados).toEqual([expect.stringMatching(/^fn_reaberta\(uuid, timestamp with time zone\) -> anon: /)]);


    expect(achados.join(" ")).not.toContain("fn_so_service");
    expect(achados.join(" ")).not.toContain("fn_fica_aberta");
    expect(achados.join(" ")).not.toContain("fn_reconcedida");
  });
});

describe("baseline.sql does not renew what it revokes", () => {
  it("the instrument is live in the real file: finds function grants and revokes", () => {
    const evs = events(SQL);
    expect(evs.filter((e) => e.tipo === "grant").length, "nenhum grant de função — o parser mudou?").toBeGreaterThan(50);
    expect(evs.filter((e) => e.tipo === "revoke").length, "nenhum revoke de função — o parser mudou?").toBeGreaterThan(50);
  });

  it("no body grants to anon/authenticated are revoked further", () => {
    expect(
      reconcessoesDoCorpo(SQL),
      "O corpo devolve um EXECUTE que o apêndice tira: num clone já apertado, a atualização REABRE a função " +
        "até o revoke chegar. Tire o GRANT do corpo (o estado final não muda) ou traga o revoke para antes.\n",
    ).toEqual([]);
  });
});
