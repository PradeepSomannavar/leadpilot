import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { camposCpfParaGravar, hashCpf } from "@/lib/contacts/cpf";

const SUPABASE = join(process.cwd(), "supabase");
const MIGRACOES = join(SUPABASE, "migrations");
const BASELINE = readFileSync(join(SUPABASE, "baseline.sql"), "utf8");

const ARQUIVO = readdirSync(MIGRACOES).find((f) => /_\d{4}_cpf_.*\.sql$/.test(f)) ?? "";
const MIGRACAO = ARQUIVO ? readFileSync(join(MIGRACOES, ARQUIVO), "utf8") : "";

const INICIO_APENDICE = BASELINE.indexOf(
  "-- ---- cifragem at-rest do CPF: encrypt_cpf / decrypt_cpf (migration 0597",
);
const FIM_APENDICE = BASELINE.indexOf("-- ---- VARREDURA anon:");
const APENDICE = INICIO_APENDICE > 0 ? BASELINE.slice(INICIO_APENDICE, FIM_APENDICE) : "";

/** Falso supabase: só o `.rpc` que `encryptCpfSql` usa. */
function supabaseCom(resposta: { data?: unknown; error?: { message: string } | null }) {
  return { rpc: async () => resposta } as never;
}

const ORIGENS = [MIGRACAO, APENDICE];

describe("a migration 0597 cria as RPCs que o código chama (tripla do repo)", () => {
  it("o arquivo existe, com NNNN no nome e a linha `-- manifest:`", () => {
    expect(ARQUIVO, "supabase/migrations/*_NNNN_cpf_*.sql não encontrado").not.toBe("");
    expect(ARQUIVO).toMatch(/^\d{14}_0597_.*\.sql$/);
    expect(MIGRACAO).toMatch(/^-- manifest: \S/m);
  });

  it("as DUAS assinaturas existem na migration e no apêndice do baseline", () => {
    for (const origem of ORIGENS) {
      expect(origem).toContain("create or replace function public.encrypt_cpf(p_plaintext text) returns bytea");
      expect(origem).toContain("create or replace function public.decrypt_cpf(p_contact_id uuid) returns text");
      // pgcrypto é a dependência real do corpo; sem a extensão o `pgp_sym_*`
      // não resolve (forward-fix medido da 0041).
      expect(origem).toContain("pgp_sym_encrypt");
      expect(origem).toContain("pgp_sym_decrypt");
      expect(origem).toMatch(/create extension if not exists pgcrypto with schema extensions/);
    }
  });

  it("no baseline o apêndice entra ANTES da VARREDURA anon, que proíbe `create function` depois dela", () => {
    const posFuncao = BASELINE.indexOf("create or replace function public.encrypt_cpf(");
    const posVarredura = BASELINE.indexOf("-- ---- VARREDURA anon:");
    expect(posFuncao).toBeGreaterThan(0);
    expect(posVarredura).toBeGreaterThan(posFuncao);
  });

  it("a chave vem do ambiente (GUC/private.app_secrets) e nunca de literal versionado", () => {
    for (const origem of ORIGENS) {
      expect(origem).toContain("current_setting('app.cpf_key', true)");
      expect(origem).toContain("private.app_secrets where name = 'cpf_key'");
      // L-09: segredo em SQL versionado é segredo público.
      expect(origem).not.toMatch(/value\s*=\s*'[^']{16,}'/);
    }
  });

  it("sem chave a função levanta a mesma régua da fn_encrypt_oauth, e as grants são da sessão", () => {
    for (const origem of ORIGENS) {
      expect(origem).toContain("CPF_ENCRYPTION_KEY ausente");
      expect(origem).toContain(
        "revoke execute on function public.encrypt_cpf(text) from public, anon",
      );
      expect(origem).toContain(
        "grant  execute on function public.encrypt_cpf(text) to authenticated, service_role",
      );
      expect(origem).toContain(
        "revoke execute on function public.decrypt_cpf(uuid) from public, anon",
      );
      expect(origem).toContain(
        "grant  execute on function public.decrypt_cpf(uuid) to authenticated, service_role",
      );
    }
  });

  it("o decrypt checa tenancy e audita ANTES de devolver o plaintext (spec 02 §2.1)", () => {
    for (const origem of ORIGENS) {
      expect(origem).toContain("select 1 from public.fn_user_org_ids() o where o = v_org");
      expect(origem).toContain("'contact.cpf_decrypted'");
      // Audit antes do retorno: decrypt sem rastro é o que a LGPD não aceita.
      expect(origem.indexOf("insert into public.api_audit_log")).toBeLessThan(
        origem.indexOf("return pgp_sym_decrypt"),
      );
    }
  });
});

describe("o código grava os DOIS campos ou NENHUM (#2522)", () => {
  it("com cifra disponível devolve hash E ciphertext — os dois, juntos", async () => {
    const campos = await camposCpfParaGravar(
      supabaseCom({ data: new Uint8Array([9, 9, 9]), error: null }),
      "529.982.247-25",
    );
    expect(campos.cpf_hash).toBe(hashCpf("529.982.247-25"));
    expect(campos.cpf_encrypted).toBeInstanceOf(Uint8Array);
  });

  it("sem cifra devolve `{}` — nunca cpf_hash sozinho, que é o que o CHECK recusa", async () => {
    const porErro = await camposCpfParaGravar(
      supabaseCom({ error: { message: "PGRST202 — function not found" } }),
      "529.982.247-25",
    );
    expect(porErro).toEqual({});
    expect(porErro).not.toHaveProperty("cpf_hash");
    expect(porErro).not.toHaveProperty("cpf_encrypted");

    // RPC existe mas a chave ainda não foi semeada: `data` nulo.
    const semChave = await camposCpfParaGravar(supabaseCom({ data: null, error: null }), "529.982.247-25");
    expect(semChave).toEqual({});
  });

  it("os TRÊS call sites passam por `camposCpfParaGravar` e nenhum grava hash sozinho", () => {
    const callSites = [
      "app/api/v1/contacts/import/route.ts",
      "app/api/v1/contacts/_handler.ts",
    ];
    for (const caminho of callSites) {
      const fonte = readFileSync(join(process.cwd(), caminho), "utf8");
      expect(fonte, `${caminho}: sem chamada a camposCpfParaGravar`).toContain(
        "camposCpfParaGravar(",
      );
      expect(
        fonte,
        `${caminho}: alguém grava cpf_hash sem passar pela paridade dos dois campos`,
      ).not.toMatch(/cpf_hash\s*=\s*hashCpf/);
    }
    // O handler tem dOIS sítios (create e patch) — contados, não presumidos.
    const handler = readFileSync(join(process.cwd(), "app/api/v1/contacts/_handler.ts"), "utf8");
    expect(handler.match(/camposCpfParaGravar\(/g)).toHaveLength(2);
  });
});
