import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "../..");
const BASELINE = readFileSync(join(RAIZ, "supabase/baseline.sql"), "utf8");
const MIGRATIONS = join(RAIZ, "supabase/migrations");

const arquivoDaMigration = readdirSync(MIGRATIONS).find((n) =>
  n.endsWith("_0240_credencial_de_enfeite_nao_derruba_a_leitura.sql"),
);
if (!arquivoDaMigration) {
  throw new Error(
    "migration 0240 não encontrada em supabase/migrations/ — sem ela o self-host que ATUALIZA não recebe a guarda",
  );
}
const MIGRATION = readFileSync(join(MIGRATIONS, arquivoDaMigration), "utf8");

/** O piso medido: o menor pacote que `fn_encrypt_oauth` produz (texto vazio, aes256). */
const PISO_MEDIDO = 66;

interface Definicao {
  /** Índice do `create` da definição. */
  inicio: number;
  /** Índice do fim do corpo (depois do `$$;`). */
  fim: number;
  /** Texto do corpo, entre os dois `$$`. */
  corpo: string;
}

function definicoesDeFuncao(texto: string, nome: string): Definicao[] {
  const out: Definicao[] = [];
  const re = new RegExp(
    `create\\s+or\\s+replace\\s+function\\s+("?public"?\\s*\\.\\s*)?"?${nome}"?\\s*\\(`,
    "gi",
  );
  for (const m of texto.matchAll(re)) {
    const inicio = m.index ?? 0;
    const abre = texto.indexOf("$$", inicio);
    const fecha = texto.indexOf("$$;", abre + 2);
    if (abre === -1 || fecha === -1) continue;
    out.push({ inicio, fim: fecha + 3, corpo: texto.slice(abre + 2, fecha) });
  }
  return out;
}

/** O atalho dos itens 1, 2 e 5: só `fn_decrypt_oauth`. */
function definicoesDe(texto: string): Definicao[] {
  return definicoesDeFuncao(texto, "fn_decrypt_oauth");
}

const DEFINICOES_BASELINE = definicoesDe(BASELINE);
const EFETIVA = DEFINICOES_BASELINE[DEFINICOES_BASELINE.length - 1];
if (!EFETIVA) throw new Error("fn_decrypt_oauth não aparece em supabase/baseline.sql");

describe("credencial de enfeite não derruba a leitura (#754)", () => {
  it("1. a definição que fica instalada tem as três guardas, na ordem, antes de decifrar", () => {
    expect(EFETIVA, "fn_decrypt_oauth não aparece no baseline").toBeDefined();
    const corpo = EFETIVA.corpo;

    const iNull = corpo.indexOf("ciphertext is null");
    const iTamanho = corpo.indexOf(String(PISO_MEDIDO));
    const iPacote = corpo.search(/get_byte\s*\(\s*ciphertext\s*,\s*0\s*\)\s*<\s*128/);
    const iDecifra = corpo.indexOf("pgp_sym_decrypt");

    expect(iNull, "falta a guarda de NULL").toBeGreaterThan(-1);
    expect(iTamanho, `falta o piso medido (${PISO_MEDIDO} bytes)`).toBeGreaterThan(-1);
    expect(iPacote, "falta a checagem de cara de pacote PGP (bit 7)").toBeGreaterThan(-1);
    expect(iDecifra, "a função não decifra mais nada").toBeGreaterThan(-1);

    expect(iNull, "NULL depois do piso").toBeLessThan(iTamanho);
    expect(iTamanho, "o piso tem de vir antes da checagem de pacote").toBeLessThan(iPacote);
    expect(iPacote, "a checagem de pacote tem de vir antes da decifra").toBeLessThan(iDecifra);

    const pisoNoSql = corpo.match(/octet_length\s*\(\s*ciphertext\s*\)\s*<\s*(\d+)/);
    expect(pisoNoSql?.[1], "piso ausente ou diferente do medido").toBe(String(PISO_MEDIDO));
  });

  it("2. o apêndice do baseline e a migration 0240 são o MESMO corpo (quem instala e quem atualiza recebem igual)", () => {
    const naMigration = definicoesDe(MIGRATION);
    expect(naMigration.length, "a migration não redefine fn_decrypt_oauth").toBe(1);
    expect(
      naMigration[0]!.corpo,
      "corpo divergente entre baseline (install) e migration 0240 (update) — quem instala do zero ficaria com outra função",
    ).toBe(EFETIVA.corpo);
  });

  it("3. todo `pgp_sym_decrypt` do schema vive num decifrador COM GUARDA (fn_decrypt_oauth ou decrypt_cpf)", () => {
    const ocorrencias = [...BASELINE.matchAll(/pgp_sym_decrypt\s*\(/g)].map((m) => m.index ?? 0);
    expect(ocorrencias.length, "sumiu o pgp_sym_decrypt do baseline?").toBeGreaterThan(0);

    const donas = [...DEFINICOES_BASELINE, ...definicoesDeFuncao(BASELINE, "decrypt_cpf")];
    const fora: number[] = [];
    for (const i of ocorrencias) {
      if (!donas.some((d) => d.inicio < i && i < d.fim)) fora.push(i);
    }
    expect(
      fora,
      `há um pgp_sym_decrypt() fora de fn_decrypt_oauth/decrypt_cpf (offset ${fora.join(", ")}) — cifra nova, guarda nova`,
    ).toEqual([]);

    // Sem os DOIS decifradores a lista de donos encolheria e o case passaria
    // por vacuidade — o mesmo cuidado do controle do cabeçalho.
    expect(DEFINICOES_BASELINE.length).toBeGreaterThan(0);
    expect(definicoesDeFuncao(BASELINE, "decrypt_cpf").length).toBeGreaterThan(0);
  });

  it("4. a ACL não reabre: continua só service_role", () => {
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

  it("5. o bloco de varredura anon continua sendo o ÚLTIMO do baseline (apêndice novo entra antes dele)", () => {
    const ultimoBloco = BASELINE.lastIndexOf("-- ---- VARREDURA anon:");
    const meuApendice = BASELINE.indexOf("(migration 0240)");
    expect(meuApendice, "apêndice da 0240 não está no baseline").toBeGreaterThan(-1);
    expect(
      meuApendice,
      "o apêndice da 0240 entrou DEPOIS do bloco de varredura anon, que tem de fechar o arquivo",
    ).toBeLessThan(ultimoBloco);
  });

  it("6. decrypt_cpf é a segunda porta, e ela TAMBÉM nasce com guarda, tenancy e audit (#2522)", () => {
    const noBaseline = definicoesDeFuncao(BASELINE, "decrypt_cpf");
    expect(noBaseline.length, "decrypt_cpf não aparece no baseline").toBeGreaterThan(0);
    const corpo = noBaseline[noBaseline.length - 1]!.corpo;

    const iNull = corpo.search(/v_cipher is null/);
    const iTamanho = corpo.search(/octet_length\s*\(\s*v_cipher\s*\)\s*<\s*66/);
    const iPacote = corpo.search(/get_byte\s*\(\s*v_cipher\s*,\s*0\s*\)\s*<\s*128/);
    const iTenancy = corpo.indexOf("fn_user_org_ids()");
    const iAudit = corpo.indexOf("insert into public.api_audit_log");
    const iDecifra = corpo.indexOf("pgp_sym_decrypt");

    expect(iNull, "falta a guarda de NULL").toBeGreaterThan(-1);
    expect(iTamanho, "falta o piso medido (66 bytes)").toBeGreaterThan(-1);
    expect(iPacote, "falta a checagem de cara de pacote PGP").toBeGreaterThan(-1);
    expect(iTenancy, "falta a checagem de organização do contato").toBeGreaterThan(-1);
    expect(iAudit, "falta o audit do decrypt").toBeGreaterThan(-1);
    expect(iDecifra, "a função não decifra nada").toBeGreaterThan(-1);

    // A MESMA ordem do conserto da 0240: null < piso < pacote < decifra.
    expect(iNull, "NULL depois do piso").toBeLessThan(iTamanho);
    expect(iTamanho, "o piso tem de vir antes da checagem de pacote").toBeLessThan(iPacote);
    expect(iPacote, "a checagem de pacote tem de vir antes da decifra").toBeLessThan(iDecifra);
    // Tenancy e audit ANTES de o plaintext sair da função.
    expect(iTenancy, "quem não é da organização lê o CPF antes da checagem").toBeLessThan(iDecifra);
    expect(iAudit, "decrypt sairia sem deixar rastro").toBeLessThan(iDecifra);

    // Quem instala (baseline) e quem atualiza (a ÚLTIMA migration que define a
    // função — 0597, depois o forward-fix 0762) recebem igual.
    const arquivo0597 = readdirSync(MIGRATIONS).find((n) => n.includes("_0597_"));
    expect(arquivo0597, "migration 0597 não está em supabase/migrations/").toBeTruthy();
    const definidoras = readdirSync(MIGRATIONS)
      .filter((n) => n.endsWith(".sql"))
      .sort()
      .map((n) => definicoesDeFuncao(readFileSync(join(MIGRATIONS, n), "utf8"), "decrypt_cpf"))
      .filter((d) => d.length > 0);
    const naMigration = definidoras.at(-1) ?? [];
    expect(naMigration.length, "a migration não define decrypt_cpf").toBe(1);
    expect(
      naMigration[0]!.corpo,
      "corpo divergente entre baseline (install) e a última migration de decrypt_cpf (update)",
    ).toBe(corpo);
  });
});
