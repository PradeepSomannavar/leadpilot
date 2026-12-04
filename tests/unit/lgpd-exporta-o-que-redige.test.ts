import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const BASELINE = fs.readFileSync(path.join(ROOT, "supabase/baseline.sql"), "utf8");
const COLETOR = fs.readFileSync(path.join(ROOT, "lib/lgpd/export-collector.ts"), "utf8");



function corposOfCleanup(): string[] {
  const corpos: string[] = [];
  const opens =
    /create or replace function\s+"?public"?\.\s*"?([a-z_]*(?:redact|redigir|anonimiz|apagar)[a-z_]*)"?/gi;
  for (const m of BASELINE.matchAll(opens)) {
    const start = m.index ?? 0;


    const end = BASELINE.indexOf("$;", start);
    corpos.push(BASELINE.slice(start, end === -1 ? BASELINE.length : end));
  }
  return corpos;
}


function tablesOfCleanup(): string[] {
  const alvos = new Set<string>();
  for (const body of corposOfCleanup()) {
    for (const m of body.matchAll(
      /\b(?:update\s+(?:"?public"?\.)?"?([a-z_]+)"?\s+set|delete\s+from\s+(?:"?public"?\.)?"?([a-z_]+)"?)/gi,
    )) {
      const t = m[1] ?? m[2];
      if (t !== undefined) alvos.add(t);
    }
  }
  return [...alvos].sort();
}

function tablesExported(): string[] {
  return [...COLETOR.matchAll(/\.from\("([a-z_]+)"\)/g)]
    .map((m) => m[1])
    .filter((t): t is string => t !== undefined)
    .sort();
}

function columnsResetAnonymization(): string[] {
  const columns = new Set<string>();
  const opens = /create or replace function\s+"?public"?\.\s*"?([a-z_]*anonimiz[a-z_]*)"?/gi;
  for (const m of BASELINE.matchAll(opens)) {
    const start = m.index ?? 0;
    const end = BASELINE.indexOf("$;", start);
    const body = BASELINE.slice(start, end === -1 ? BASELINE.length : end);
    for (const a of body.matchAll(/\bnew\.([a-z_]+)\s*:=/gi)) if (a[1]) columns.add(a[1]);
  }
  return [...columns].sort();
}

function columnsContactExported(): Set<string> {
  const columns = new Set<string>();
  for (const m of COLETOR.matchAll(/\.from\("contacts"\)\s*\.select\(\s*"([^"]+)"/g)) {
    for (const c of (m[1] ?? "").split(",")) columns.add(c.trim());
  }
  return columns;
}

describe("LGPD: export achieves everything the newsroom achieves", () => {
  it("CONTROL: both scans find the table (otherwise the test passes by measuring the void)", () => {
    expect(tablesOfCleanup().length).toBeGreaterThan(3);
    expect(tablesExported().length).toBeGreaterThan(3);
    expect(tablesOfCleanup()).toContain("conversation_drafts");
    expect(tablesOfCleanup()).toContain("contact_field_proposals");
  });

  it("CONTROL: the newsroom scan sees the table that trigger 0184 added", () => {
    expect(tablesOfCleanup()).toContain("calendar_appointments");
  });

  it("every table that anonymization clears is visited by export", () => {
    const exported = new Set(tablesExported());
    const missing = tablesOfCleanup().filter((t) => !exported.has(t));
    expect(
      missing,
      "Estas tabelas são limpas quando o titular pede anonimização (redigidas ou " +
        "APAGADAS) e NÃO são coletadas quando ele pede acesso (Art. 18 II). O que " +
        "se apaga a pedido " +
        "dele é o que se entrega a pedido dele — acrescente o bloco em " +
        "`lib/lgpd/export-collector.ts`, espelhando o de `crm_lead_activities`:\n" +
        missing.map((f) => `  ${f}`).join("\n"),
    ).toEqual([]);
  });

  it("every column of the contact that the anonymization resets is read by export", () => {
    const reset = columnsResetAnonymization();


    expect(reset).toContain("custom_fields");
    const exported = columnsContactExported();
    expect(reset.filter((c) => !exported.has(c))).toEqual([]);
  });
});
