import { describe, expect, it } from "vitest";
import { lastLine, sql } from "./gov-helpers";

const CHAVE = "chave-de-teste-0754-0123456789abcdef0123456789abcdef";
const OUTRA_CHAVE = "outra-chave-de-teste-0754-fedcba9876543210fedcba9876";

const comChave = (script: string, chave = CHAVE) => `
  select set_config('app.nuvemshop_oauth_key', '${chave}', false);
  ${script}
`;

const comCodigo = (script: string) => `\\set VERBOSITY verbose\n${script}`;

/** stderr do psql quando o script estoura (ON_ERROR_STOP=1 derruba o processo). */
function erroDe(fn: () => unknown): string {
  try {
    fn();
    return "";
  } catch (err) {
    return String((err as { stderr?: string }).stderr ?? err);
  }
}

describe("#754 — a leitura de credencial não é derrubada por valor que não é cifra", () => {
  it("sentinela de 1 byte (o byte de enfeite) devolve null", () => {
    const out = lastLine(
      sql(
        comChave(
          `select coalesce(public.fn_decrypt_oauth('\\x00'::bytea)::text, '<nulo>');`,
        ),
      ),
    );
    expect(out).toBe("<nulo>");
  });

  it("bytea vazio devolve null", () => {
    const out = lastLine(
      sql(comChave(`select coalesce(public.fn_decrypt_oauth(''::bytea)::text, '<nulo>');`)),
    );
    expect(out).toBe("<nulo>");
  });

  it("valor sem cara de pacote PGP (JSON em claro na coluna) devolve null", () => {
    // 200+ bytes: passa em qualquer piso de tamanho. O que o reprova é o
    // primeiro byte — pacote PGP tem o bit 7 ligado, e `{` não tem.
    const out = lastLine(
      sql(
        comChave(
          `select coalesce(public.fn_decrypt_oauth(('{"client_secret":"' || repeat('b', 200) || '"}')::bytea)::text, '<nulo>');`,
        ),
      ),
    );
    expect(out).toBe("<nulo>");
  });

  it("ida e volta de verdade continua abrindo o que foi cifrado", () => {
    const out = lastLine(
      sql(
        comChave(
          `select coalesce(public.fn_decrypt_oauth(public.fn_encrypt_oauth('token-do-teste-0754')), '<nulo>');`,
        ),
      ),
    );
    expect(out).toBe("token-do-teste-0754");
  });

  it("cifra de verdade com a chave errada AINDA levanta — não vira null silencioso", () => {
    const stderr = erroDe(() =>
      sql(comCodigo(`
        select set_config('app.nuvemshop_oauth_key', '${CHAVE}', false);
        create temp table ct_0754 as select public.fn_encrypt_oauth('segredo') as ct;
        select set_config('app.nuvemshop_oauth_key', '${OUTRA_CHAVE}', false);
        select public.fn_decrypt_oauth(ct) from ct_0754;
      `)),
    );
    expect(stderr, "a chave errada passou batido: a guarda engoliu uma cifra de verdade").toContain(
      "Wrong key or corrupt data",
    );
    expect(stderr).toContain("39000");
  });

  it("lixo com cara de pacote (bit 7 ligado) também levanta — a guarda não é rede de tudo", () => {
    const stderr = erroDe(() =>
      sql(
        comCodigo(
          comChave(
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
