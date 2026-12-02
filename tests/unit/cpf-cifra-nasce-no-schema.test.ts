import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { camposCpfParaGravar, hashCpf } from "@/lib/contacts/cpf";

const SUPABASE = join(process.cwd(), "supabase");
const MIGRATIONS = join(SUPABASE, "migrations");
const BASELINE = readFileSync(join(SUPABASE, "baseline.sql"), "utf8");

const FILE = readdirSync(MIGRATIONS).find((f) => /_\d{4}_cpf_.*\.sql$/.test(f)) ?? "";
const MIGRATION = FILE ? readFileSync(join(MIGRATIONS, FILE), "utf8") : "";

const START_APPENDIX = BASELINE.indexOf(
  "-- ---- cifragem at-rest do CPF: encrypt_cpf / decrypt_cpf (migration 0597",
);
const END_APPENDIX = BASELINE.indexOf("-- ---- VARREDURA anon:");
const APPENDIX = START_APPENDIX > 0 ? BASELINE.slice(START_APPENDIX, END_APPENDIX) : "";


function supabaseWith(answer: { data?: unknown; error?: { message: string } | null }) {
  return { rpc: async () => answer } as never;
}

const ORIGENS = [MIGRATION, APPENDIX];

describe("migration 0597 creates the RPCs that the code calls (repo triple)", () => {
  it("the file exists, with NNNN in the name and the line `-- manifest:`", () => {
    expect(FILE, "supabase/migrations/*_NNNN_cpf_*.sql não encontrado").not.toBe("");
    expect(FILE).toMatch(/^\d{14}_0597_.*\.sql$/);
    expect(MIGRATION).toMatch(/^-- manifest: \S/m);
  });

  it("BOTH signatures exist in the migration and in the baseline appendix", () => {
    for (const origin of ORIGENS) {
      expect(origin).toContain("create or replace function public.encrypt_cpf(p_plaintext text) returns bytea");
      expect(origin).toContain("create or replace function public.decrypt_cpf(p_contact_id uuid) returns text");


      expect(origin).toContain("pgp_sym_encrypt");
      expect(origin).toContain("pgp_sym_decrypt");
      expect(origin).toMatch(/create extension if not exists pgcrypto with schema extensions/);
    }
  });

  it("in the baseline the appendix enters BEFORE the anon SCAN, which prohibits `create function` after it", () => {
    const postFunction = BASELINE.indexOf("create or replace function public.encrypt_cpf(");
    const postScan = BASELINE.indexOf("-- ---- VARREDURA anon:");
    expect(postFunction).toBeGreaterThan(0);
    expect(postScan).toBeGreaterThan(postFunction);
  });

  it("the key comes from the environment (GUC/private.app_secrets) and never from a versioned literal", () => {
    for (const origin of ORIGENS) {
      expect(origin).toContain("current_setting('app.cpf_key', true)");
      expect(origin).toContain("private.app_secrets where name = 'cpf_key'");

      expect(origin).not.toMatch(/value\s*=\s*'[^']{16,}'/);
    }
  });

  it("without a key, the function raises the same rule as fn_encrypt_oauth, and the grants are from the session", () => {
    for (const origin of ORIGENS) {
      expect(origin).toContain("CPF_ENCRYPTION_KEY ausente");
      expect(origin).toContain(
        "revoke execute on function public.encrypt_cpf(text) from public, anon",
      );
      expect(origin).toContain(
        "grant  execute on function public.encrypt_cpf(text) to authenticated, service_role",
      );
      expect(origin).toContain(
        "revoke execute on function public.decrypt_cpf(uuid) from public, anon",
      );
      expect(origin).toContain(
        "grant  execute on function public.decrypt_cpf(uuid) to authenticated, service_role",
      );
    }
  });

  it("decrypt checks tenancy and audits BEFORE returning plaintext (spec 02 §2.1)", () => {
    for (const origin of ORIGENS) {
      expect(origin).toContain("select 1 from public.fn_user_org_ids() o where o = v_org");
      expect(origin).toContain("'contact.cpf_decrypted'");

      expect(origin.indexOf("insert into public.api_audit_log")).toBeLessThan(
        origin.indexOf("return pgp_sym_decrypt"),
      );
    }
  });
});

describe("the code writes BOTH fields or NONE (#2522)", () => {
  it("with cipher available returns hash AND ciphertext — both, together", async () => {
    const fields = await camposCpfParaGravar(
      supabaseWith({ data: new Uint8Array([9, 9, 9]), error: null }),
      "529.982.247-25",
    );
    expect(fields.cpf_hash).toBe(hashCpf("529.982.247-25"));
    expect(fields.cpf_encrypted).toBeInstanceOf(Uint8Array);
  });

  it("no cipher returns `{}` — never cpf_hash alone, which is what CHECK refuses", async () => {
    const byError = await camposCpfParaGravar(
      supabaseWith({ error: { message: "PGRST202 — function not found" } }),
      "529.982.247-25",
    );
    expect(byError).toEqual({});
    expect(byError).not.toHaveProperty("cpf_hash");
    expect(byError).not.toHaveProperty("cpf_encrypted");


    const withoutKey = await camposCpfParaGravar(supabaseWith({ data: null, error: null }), "529.982.247-25");
    expect(withoutKey).toEqual({});
  });

  it("the THREE call sites go through `camposCpfParaGravar` and none writes hash alone", () => {
    const callWebsites = [
      "app/api/v1/contacts/import/route.ts",
      "app/api/v1/contacts/_handler.ts",
    ];
    for (const path of callWebsites) {
      const source = readFileSync(join(process.cwd(), path), "utf8");
      expect(source, `${path}: sem chamada a camposCpfParaGravar`).toContain(
        "camposCpfParaGravar(",
      );
      expect(
        source,
        `${path}: alguém grava cpf_hash sem passar pela paridade dos dois campos`,
      ).not.toMatch(/cpf_hash\s*=\s*hashCpf/);
    }

    const handler = readFileSync(join(process.cwd(), "app/api/v1/contacts/_handler.ts"), "utf8");
    expect(handler.match(/camposCpfParaGravar\(/g)).toHaveLength(2);
  });
});
