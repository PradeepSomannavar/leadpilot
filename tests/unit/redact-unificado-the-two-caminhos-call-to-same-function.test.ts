import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const BASELINE = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
const MIGRATIONS = join(ROOT, "supabase", "migrations");

function lastDefinition(text: string, name: string): string {
  let last = "";
  const re = new RegExp(
    `create\\s+or\\s+replace\\s+function\\s+(?:"?public"?\\.)?"?${name}"?\\s*\\(`,
    "gi",
  );
  for (let m = re.exec(text); m !== null; m = re.exec(text)) {
    const opening = /\$([a-z_]*)\$/i.exec(text.slice(m.index, m.index + 600));
    if (!opening) continue;
    const brand = opening[0];
    const end = text.indexOf(brand, m.index + opening.index + brand.length);
    if (end === -1) continue;
    last = text.slice(m.index, end + brand.length);
  }
  return last;
}

const chain = readdirSync(MIGRATIONS)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(join(MIGRATIONS, f), "utf8"))
  .join("\n");

const portaoInBaseline = lastDefinition(BASELINE, "fn_lgpd_anonymize_contact");
const portaoInChain = lastDefinition(chain, "fn_lgpd_anonymize_contact");
const cascatas = lastDefinition(BASELINE, "fn_lgpd_cascade_redact_contact");
const route = readFileSync(
  join(ROOT, "app", "api", "v1", "lgpd", "anonymize", "route.ts"),
  "utf8",
);
const helperOrder = readFileSync(join(ROOT, "lib", "lgpd", "redact-cascade.ts"), "utf8");
const worker = readFileSync(join(ROOT, "workers", "lgpd-redact-worker.ts"), "utf8");
const dialog = readFileSync(join(ROOT, "components", "contacts", "AnonymizeDialog.tsx"), "utf8");

describe("unified redact: both paths call the SAME function", () => {
  it("CONTROL: the probes found the bodies — if they don't, the green is worthless", () => {


    expect(portaoInBaseline.length).toBeGreaterThan(400);
    expect(portaoInChain.length).toBeGreaterThan(400);
    expect(cascatas.length).toBeGreaterThan(2000);
    expect(portaoInBaseline).toContain("fn_lgpd_anonymize_contact");
  });

  it("the button gate CALLS the canonical cascade — baseline AND migration chain", () => {
    for (const [origin, body] of [
      ["baseline", portaoInBaseline],
      ["cadeia", portaoInChain],
    ] as const) {
      expect(
        body,
        `${origin}: o portão não chama fn_lgpd_cascade_redact_contact — os dois caminhos voltam a ter conjuntos diferentes (issue #1504)`,
      ).toContain("public.fn_lgpd_cascade_redact_contact(");
    }
  });

  it("gate does not write on its own — no table writing in body", () => {


    expect(portaoInBaseline).not.toMatch(/\bupdate\s+(?:public\.)?"?[a-z_]+"?\s+set\b/i);
    expect(portaoInBaseline).not.toMatch(/\bdelete\s+from\s+(?:public\.)?"?[a-z_]+/i);
    expect(portaoInChain).not.toMatch(/\bupdate\s+(?:public\.)?"?[a-z_]+"?\s+set\b/i);
    expect(portaoInChain).not.toMatch(/\bdelete\s+from\s+(?:public\.)?"?[a-z_]+/i);
  });

  it("0229 gates continue: MFA, 42501 and mutex before `for update`", () => {
    for (const body of [portaoInBaseline, portaoInChain]) {
      expect(body).toContain("fn_session_mfa_proven");
      expect(body).toContain("contact_anonymize_forbidden");
      expect(body).toContain("errcode='42501'");
      expect(body.indexOf("fn_service_lock")).toBeLessThan(body.indexOf("for update"));
    }
  });

  it("the screen route calls the gate, and the gate is the one in the chain (0414)", () => {
    expect(route).toContain('"fn_lgpd_anonymize_contact"');
    expect(chain).toContain("create or replace function public.fn_lgpd_anonymize_contact(");

    expect(readdirSync(MIGRATIONS).some((f) => /^2026\d{10}_0414_.*\.sql$/.test(f))).toBe(true);
  });

  it("the formal request calls the SAME cascade — helper and worker", () => {
    expect(helperOrder).toContain('"fn_lgpd_cascade_redact_contact"');
    expect(worker).toContain('from "@/lib/lgpd/redact-cascade"');
    expect(worker).toContain("cascadeRedactContact(");
  });

  it("the dialogue promises the label that the waterfall records", () => {


    expect(cascatas).toContain("Cliente Anonimizado #");
    expect(dialog).toContain("Cliente Anonimizado #N");
    expect(dialog).not.toContain("Contato Anonimizado #N");
  });
});
