import { describe, expect, it } from "vitest";
import { lastLine, sql } from "./gov-helpers";

const KEY = "chave-de-teste-0754-0123456789abcdef0123456789abcdef";
const OTHERCHAVE = "outra-chave-de-teste-0754-fedcba9876543210fedcba9876";

const withKey = (script: string, key = KEY) => `
  select set_config('app.nuvemshop_oauth_key', '${key}', false);
  ${script}
`;

const withCode = (script: string) => `\\set VERBOSITY verbose\n${script}`;


function errorOf(fn: () => unknown): string {
  try {
    fn();
    return "";
  } catch (err) {
    return String((err as { stderr?: string }).stderr ?? err);
  }
}

describe("#754 — credential reading is not overturned by value that is not a cipher", () => {
  it("1-byte sentinel (the garnish byte) returns null", () => {
    const out = lastLine(
      sql(
        withKey(
          `select coalesce(public.fn_decrypt_oauth('\\x00'::bytea)::text, '<nulo>');`,
        ),
      ),
    );
    expect(out).toBe("<nulo>");
  });

  it("empty bytea returns null", () => {
    const out = lastLine(
      sql(withKey(`select coalesce(public.fn_decrypt_oauth(''::bytea)::text, '<nulo>');`)),
    );
    expect(out).toBe("<nulo>");
  });

  it("faceless value of PGP packet (clear JSON in column) returns null", () => {


    const out = lastLine(
      sql(
        withKey(
          `select coalesce(public.fn_decrypt_oauth(('{"client_secret":"' || repeat('b', 200) || '"}')::bytea)::text, '<nulo>');`,
        ),
      ),
    );
    expect(out).toBe("<nulo>");
  });

  it("real round trip continues to open what was encrypted", () => {
    const out = lastLine(
      sql(
        withKey(
          `select coalesce(public.fn_decrypt_oauth(public.fn_encrypt_oauth('token-do-teste-0754')), '<nulo>');`,
        ),
      ),
    );
    expect(out).toBe("token-do-teste-0754");
  });

  it("real cipher with the wrong key STILL raises — doesn't turn silent null", () => {
    const stderr = errorOf(() =>
      sql(withCode(`
        select set_config('app.nuvemshop_oauth_key', '${KEY}', false);
        create temp table ct_0754 as select public.fn_encrypt_oauth('segredo') as ct;
        select set_config('app.nuvemshop_oauth_key', '${OTHERCHAVE}', false);
        select public.fn_decrypt_oauth(ct) from ct_0754;
      `)),
    );
    expect(stderr, "a chave errada passou batido: a guarda engoliu uma cifra de verdade").toContain(
      "Wrong key or corrupt data",
    );
    expect(stderr).toContain("39000");
  });

  it("package-looking garbage (bit 7 on) also raises — the guard is not a network for everything", () => {
    const stderr = errorOf(() =>
      sql(
        withCode(
          withKey(
            `select public.fn_decrypt_oauth(('\\xC3' || repeat('00', 100))::bytea);`,
          ),
        ),
      ),
    );
    expect(
      stderr,
      "101 bytes começando em 0xC3 não é cifra do par, e isso tem de aparecer (não é sentinela)",
    ).toContain("39000");
  });
});
