import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GOV_MANAGER, GOV_ORG, seedGov } from "./gov-helpers";

const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});

beforeAll(() => {
  seedGov();
});

afterAll(() => pool.end());

async function actor(user: string | null, sql: string, args: unknown[] = []) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(user ? "set local role authenticated" : "set local role anon");
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: user, role: user ? "authenticated" : "anon", aal: "aal2" }),
    ]);
    const r = await client.query(sql, args);
    await client.query("commit");
    return r;
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
}

function operar(org: string, acao: string, tag: string, destino: string | null, cor: string | null) {
  return actor(
    GOV_MANAGER,
    "select public.fn_vocabulario_de_tags_operar($1,$2,$3,$4,$5) as r",
    [org, acao, tag, destino, cor],
  );
}

type Retorno = {
  acao: string;
  alterou: boolean;
  juntou?: boolean;
  destino: string | null;
  regras: number;
};

/** O vocabulário curado como está GRAVADO — não a leitura, que tem a sua regra. */
async function vocabulario(org: string): Promise<{ tag: string; cor?: string; descricao?: string }[]> {
  const r = await pool.query("select settings -> 'tags' as tags from public.organizations where id = $1", [org]);
  return (r.rows[0]?.tags ?? []) as { tag: string; cor?: string; descricao?: string }[];
}

/** Grava o vocabulário à mão, no formato que a 0264/0336 já lê (string ou objeto). */
async function semearVocabulario(org: string, entradas: unknown[]) {
  await pool.query(
    "update public.organizations set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{tags}', $2::jsonb) where id = $1",
    [org, JSON.stringify(entradas)],
  );
}

describe("renomear que junta guarda a cor e avisa (issue #2801)", () => {
  it("fonte com cor, destino sem — a cor da fonte sobrevive, e a resposta AVISA que juntou", async () => {
    // O caso medido na issue, com "b" (sem cor) ANTES de "a" na lista: é a
    // ordem que fazia o dedupe escolher a entrada vazia.
    await semearVocabulario(GOV_ORG, [{ tag: "b" }, { tag: "a", cor: "#ab4aba" }]);

    const r = await operar(GOV_ORG, "renomear", "a", "b", null);
    const retorno = r.rows[0].r as Retorno;

    expect(await vocabulario(GOV_ORG)).toEqual([{ tag: "b", cor: "#ab4aba" }]);
    expect(retorno.juntou).toBe(true);
    expect(retorno.alterou).toBe(true);
  });

  it("o mesmo, com a fonte ANTES da destino na lista — o resultado não depende da posição", async () => {
    await semearVocabulario(GOV_ORG, [{ tag: "a", cor: "#ab4aba" }, { tag: "b" }]);

    const r = await operar(GOV_ORG, "renomear", "a", "b", null);
    expect(await vocabulario(GOV_ORG)).toEqual([{ tag: "b", cor: "#ab4aba" }]);
    expect((r.rows[0].r as Retorno).juntou).toBe(true);
  });

  it("as DUAS com cor: fica a que já ocupava a posição de destino (documentado na PR)", async () => {
    await semearVocabulario(GOV_ORG, [
      { tag: "b", cor: "#111111" },
      { tag: "a", cor: "#ab4aba" },
    ]);

    const r = await operar(GOV_ORG, "renomear", "a", "b", null);
    expect(await vocabulario(GOV_ORG)).toEqual([{ tag: "b", cor: "#111111" }]);
    expect((r.rows[0].r as Retorno).juntou).toBe(true);
  });

  it("`descricao` é metadado: sobrevive junto da cor, pelo mesmo desempate", async () => {
    await semearVocabulario(GOV_ORG, [{ tag: "b" }, { tag: "a", descricao: "cliente recorrente" }]);

    const r = await operar(GOV_ORG, "renomear", "a", "b", null);
    expect(await vocabulario(GOV_ORG)).toEqual([{ tag: "b", descricao: "cliente recorrente" }]);
    expect((r.rows[0].r as Retorno).juntou).toBe(true);
  });

  it("`juntar` para um destino que existe também junta e avisa; a cor do destino é a que fica", async () => {
    await semearVocabulario(GOV_ORG, [{ tag: "a" }, { tag: "b", cor: "#111111" }]);

    const r = await operar(GOV_ORG, "juntar", "a", "b", null);
    const retorno = r.rows[0].r as Retorno;
    expect(await vocabulario(GOV_ORG)).toEqual([{ tag: "b", cor: "#111111" }]);
    expect(retorno.juntou).toBe(true);
    expect(retorno.alterou).toBe(true);
  });

  it("renomear que NÃO junta continua `juntou: false` e preserva a cor", async () => {
    // Marcador que é sempre `true` é marcador morto: quem lê para de acreditar
    // nele. Renome para nome que não existia continua sendo renome.
    await semearVocabulario(GOV_ORG, [{ tag: "a", cor: "#ab4aba" }]);

    const r = await operar(GOV_ORG, "renomear", "a", "Promoção", null);
    const retorno = r.rows[0].r as Retorno;
    expect(await vocabulario(GOV_ORG)).toEqual([{ tag: "Promoção", cor: "#ab4aba" }]);
    expect(retorno.juntou).toBe(false);
    expect(retorno.alterou).toBe(true);
  });

  it("excluir não é junção: `juntou: false` mesmo a duas entradas com o mesmo nome", async () => {
    // O marcador é do ramo renomear/juntar. Excluir tira a entrada; dizer que
    // juntou seria mentir sobre a própria ação.
    await semearVocabulario(GOV_ORG, [{ tag: "a", cor: "#ab4aba" }, { tag: "A" }]);

    const r = await operar(GOV_ORG, "excluir", "a", null, null);
    expect((r.rows[0].r as Retorno).juntou).toBe(false);
    expect(await vocabulario(GOV_ORG)).toEqual([]);
  });

  it("o ramo `definir_cor` (0336) segue preferindo metadado — a mudança não o tocou", async () => {
    await semearVocabulario(GOV_ORG, ["vip", { tag: "vip", cor: "#0091ff" }]);

    const r = await operar(GOV_ORG, "definir_cor", "vip", null, "#e54d2e");
    expect((r.rows[0].r as Retorno).alterou).toBe(true);
    expect(await vocabulario(GOV_ORG)).toEqual([{ tag: "vip", cor: "#e54d2e" }]);
  });
});
