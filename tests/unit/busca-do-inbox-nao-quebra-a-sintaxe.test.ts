import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { termoSeguroParaOr } from "@/app/api/v1/conversations/_handler";


function analyzes(or: string) {
  let level = 0;
  let conditions = 1;
  let minimum = 0;
  for (const ch of or) {
    if (ch === "(") level++;
    else if (ch === ")") {
      level--;
      if (level < minimum) minimum = level;
    } else if (ch === "," && level === 0) conditions++;
  }
  return { condicoes: conditions, nivel: level, minimo: minimum };
}


function orOfHandler(termBruto: string): string {
  const s = termoSeguroParaOr(termBruto);
  const fields = [`display_name.ilike.*${s}*`, `name.ilike.*${s}*`].join(",");
  const c = createClient("http://exemplo.local", "chave-de-teste");
  const url = (c.from("contacts").select("id").or(fields) as unknown as { url: URL }).url;
  const bruto = decodeURIComponent(url.searchParams.get("or") ?? "");
  return bruto.startsWith("(") && bruto.endsWith(")") ? bruto.slice(1, -1) : bruto;
}

describe("Inbox search does not break PostgREST syntax", () => {
  it("CONTROL: common name produces exactly 2 conditions, balanced", () => {
    const or = orOfHandler("Silva");
    expect(analyzes(or), `or=${or}`).toEqual({ condicoes: 2, nivel: 0, minimo: 0 });
  });

  it("comma in the term does NOT become an extra condition", () => {
    const or = orOfHandler("Silva, João");
    expect(analyzes(or).condicoes, `or=${or}`).toBe(2);
  });

  it("parenthesis that CLOSES without opening DOES NOT unbalance", () => {
    const or = orOfHandler("Silva) ou 1=1");
    expect(analyzes(or).minimo, `or=${or}`).toBe(0);
  });

  it("parenthesis that OPENS without closing DOES NOT unbalance", () => {
    const or = orOfHandler("Silva (Filho");
    expect(analyzes(or).nivel, `or=${or}`).toBe(0);
  });

  it("ilike's `%` wildcard remains escaped — it is not part of the or= grammar", () => {
    expect(termoSeguroParaOr("100% certo")).toContain("\\%");
  });

  it("the term continues FILTERING: it does not become a universal wildcard", () => {


    const s = termoSeguroParaOr("Silva, João");
    expect(s).toContain("Silva");
    expect(s).toContain("João");
    expect(s.replace(/\*/g, "").trim()).not.toBe("");
  });
});
