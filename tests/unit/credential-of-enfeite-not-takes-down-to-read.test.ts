import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../..");
const BASELINE = readFileSync(join(ROOT, "supabase/baseline.sql"), "utf8");
const MIGRATIONS = join(ROOT, "supabase/migrations");

const fileOfMigration = readdirSync(MIGRATIONS).find((n) =>
  n.endsWith("_0240_credencial_de_enfeite_nao_derruba_a_leitura.sql"),
);
if (!fileOfMigration) {
  throw new Error(
    "migration 0240 não encontrada em supabase/migrations/ — sem ela o self-host que ATUALIZA não recebe a guarda",
  );
}
const MIGRATION = readFileSync(join(MIGRATIONS, fileOfMigration), "utf8");


const FLOOR_MEASURED = 66;

interface Definition {

  inicio: number;

  fim: number;

  corpo: string;
}

function definitionsOfFunction(text: string, name: string): Definition[] {
  const out: Definition[] = [];
  const re = new RegExp(
    `create\\s+or\\s+replace\\s+function\\s+("?public"?\\s*\\.\\s*)?"?${name}"?\\s*\\(`,
    "gi",
  );
  for (const m of text.matchAll(re)) {
    const start = m.index ?? 0;
    const opens = text.indexOf("$$", start);
    const closes = text.indexOf("$$;", opens + 2);
    if (opens === -1 || closes === -1) continue;
    out.push({ inicio: start, fim: closes + 3, corpo: text.slice(opens + 2, closes) });
  }
  return out;
}


function definitionsOf(text: string): Definition[] {
  return definitionsOfFunction(text, "fn_decrypt_oauth");
}

const DEFINITIONS_BASELINE = definitionsOf(BASELINE);
const EFETIVA = DEFINITIONS_BASELINE[DEFINITIONS_BASELINE.length - 1];
if (!EFETIVA) throw new Error("fn_decrypt_oauth não aparece em supabase/baseline.sql");

describe("decoration credential does not drop the reading (#754)", () => {
  it("1. the definition that is installed has the three guards, in order, before deciphering", () => {
    expect(EFETIVA, "fn_decrypt_oauth não aparece no baseline").toBeDefined();
    const body = EFETIVA.corpo;

    const iNull = body.indexOf("ciphertext is null");
    const iSize = body.indexOf(String(FLOOR_MEASURED));
    const iPackage = body.search(/get_byte\s*\(\s*ciphertext\s*,\s*0\s*\)\s*<\s*128/);
    const iDecifra = body.indexOf("pgp_sym_decrypt");

    expect(iNull, "falta a guarda de NULL").toBeGreaterThan(-1);
    expect(iSize, `falta o piso medido (${FLOOR_MEASURED} bytes)`).toBeGreaterThan(-1);
    expect(iPackage, "falta a checagem de cara de pacote PGP (bit 7)").toBeGreaterThan(-1);
    expect(iDecifra, "a função não decifra mais nada").toBeGreaterThan(-1);

    expect(iNull, "NULL depois do piso").toBeLessThan(iSize);
    expect(iSize, "o piso tem de vir antes da checagem de pacote").toBeLessThan(iPackage);
    expect(iPackage, "a checagem de pacote tem de vir antes da decifra").toBeLessThan(iDecifra);

    const floorInSql = body.match(/octet_length\s*\(\s*ciphertext\s*\)\s*<\s*(\d+)/);
    expect(floorInSql?.[1], "piso ausente ou diferente do medido").toBe(String(FLOOR_MEASURED));
  });

  it("2. the baseline appendix and migration 0240 are the SAME body (those who install and those who update receive the same)", () => {
    const inMigration = definitionsOf(MIGRATION);
    expect(inMigration.length, "a migration não redefine fn_decrypt_oauth").toBe(1);
    expect(
      inMigration[0]!.corpo,
      "corpo divergente entre baseline (install) e migration 0240 (update) — quem instala do zero ficaria com outra função",
    ).toBe(EFETIVA.corpo);
  });

  it("3. all `pgp_sym_decrypt` of the schema lives in a GUARDED decryptor (fn_decrypt_oauth or decrypt_cpf)", () => {
    const incidents = [...BASELINE.matchAll(/pgp_sym_decrypt\s*\(/g)].map((m) => m.index ?? 0);
    expect(incidents.length, "sumiu o pgp_sym_decrypt do baseline?").toBeGreaterThan(0);

    const donas = [...DEFINITIONS_BASELINE, ...definitionsOfFunction(BASELINE, "decrypt_cpf")];
    const outLocal: number[] = [];
    for (const i of incidents) {
      if (!donas.some((d) => d.inicio < i && i < d.fim)) outLocal.push(i);
    }
    expect(
      outLocal,
      `há um pgp_sym_decrypt() fora de fn_decrypt_oauth/decrypt_cpf (offset ${outLocal.join(", ")}) — cifra nova, guarda nova`,
    ).toEqual([]);



    expect(DEFINITIONS_BASELINE.length).toBeGreaterThan(0);
    expect(definitionsOfFunction(BASELINE, "decrypt_cpf").length).toBeGreaterThan(0);
  });

  it("4. the ACL does not reopen: it remains only service_role", () => {
    expect(MIGRATION).toMatch(
      /grant execute on function public\.fn_decrypt_oauth\(bytea\) to service_role;/,
    );
    expect(
      MIGRATION,
      "a migration concedeu EXECUTE a anon/authenticated/public — a função lê a chave mestra",
    ).not.toMatch(
      /grant execute on function public\.fn_decrypt_oauth\(bytea\) to (public|anon|authenticated)/,
    );
  });

  it("5. the anon scan block remains the LAST one in the baseline (new appendix comes before it)", () => {
    const lastBlock = BASELINE.lastIndexOf("-- ---- VARREDURA anon:");
    const myAppendix = BASELINE.indexOf("(migration 0240)");
    expect(myAppendix, "apêndice da 0240 não está no baseline").toBeGreaterThan(-1);
    expect(
      myAppendix,
      "o apêndice da 0240 entrou DEPOIS do bloco de varredura anon, que tem de fechar o arquivo",
    ).toBeLessThan(lastBlock);
  });

  it("6. decrypt_cpf is the second port, and it ALSO comes with guard, tenancy and audit (#2522)", () => {
    const inBaseline = definitionsOfFunction(BASELINE, "decrypt_cpf");
    expect(inBaseline.length, "decrypt_cpf não aparece no baseline").toBeGreaterThan(0);
    const body = inBaseline[inBaseline.length - 1]!.corpo;

    const iNull = body.search(/v_cipher is null/);
    const iSize = body.search(/octet_length\s*\(\s*v_cipher\s*\)\s*<\s*66/);
    const iPackage = body.search(/get_byte\s*\(\s*v_cipher\s*,\s*0\s*\)\s*<\s*128/);
    const iTenancy = body.indexOf("fn_user_org_ids()");
    const iAudit = body.indexOf("insert into public.api_audit_log");
    const iDecifra = body.indexOf("pgp_sym_decrypt");

    expect(iNull, "falta a guarda de NULL").toBeGreaterThan(-1);
    expect(iSize, "falta o piso medido (66 bytes)").toBeGreaterThan(-1);
    expect(iPackage, "falta a checagem de cara de pacote PGP").toBeGreaterThan(-1);
    expect(iTenancy, "falta a checagem de organização do contato").toBeGreaterThan(-1);
    expect(iAudit, "falta o audit do decrypt").toBeGreaterThan(-1);
    expect(iDecifra, "a função não decifra nada").toBeGreaterThan(-1);


    expect(iNull, "NULL depois do piso").toBeLessThan(iSize);
    expect(iSize, "o piso tem de vir antes da checagem de pacote").toBeLessThan(iPackage);
    expect(iPackage, "a checagem de pacote tem de vir antes da decifra").toBeLessThan(iDecifra);

    expect(iTenancy, "quem não é da organização lê o CPF antes da checagem").toBeLessThan(iDecifra);
    expect(iAudit, "decrypt sairia sem deixar rastro").toBeLessThan(iDecifra);



    const file0597 = readdirSync(MIGRATIONS).find((n) => n.includes("_0597_"));
    expect(file0597, "migration 0597 não está em supabase/migrations/").toBeTruthy();
    const defining = readdirSync(MIGRATIONS)
      .filter((n) => n.endsWith(".sql"))
      .sort()
      .map((n) => definitionsOfFunction(readFileSync(join(MIGRATIONS, n), "utf8"), "decrypt_cpf"))
      .filter((d) => d.length > 0);
    const inMigration = defining.at(-1) ?? [];
    expect(inMigration.length, "a migration não define decrypt_cpf").toBe(1);
    expect(
      inMigration[0]!.corpo,
      "corpo divergente entre baseline (install) e a última migration de decrypt_cpf (update)",
    ).toBe(body);
  });
});
