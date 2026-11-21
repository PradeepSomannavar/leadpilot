
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 4,
});

/** O único id que a 0085 semeou em `ai_routers` — e que a OpenRouter rejeita. */
const ID_SEMEADO = "claude-haiku-4-5";
const HAIKU_DA_REQUESTY = "anthropic/claude-haiku-4-5";

async function criarOrganizacao(settings: Record<string, unknown> = {}): Promise<string> {
  const org = randomUUID();
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, $2, 'Roteador Automatico', 'Roteador Automatico')`,
    [org, `rot-auto-${org}`],
  );
  await pool.query(`update organizations set settings = $2::jsonb where id = $1`, [
    org,
    JSON.stringify(settings),
  ]);
  return org;
}

const NA_OPENROUTER = { llm: { provider: "openrouter" } };

const CURA_DO_APENDICE = (() => {
  const sql = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
  const rotulo = sql.indexOf('-- ---- classificador do roteador nasce "Automático" (migration 0530) ----');
  if (rotulo < 0) throw new Error("bloco da 0530 ausente do apêndice do baseline.sql");
  const fimDoBloco = sql.indexOf("\n-- ---- ", rotulo + 10);
  const bloco = sql.slice(rotulo, fimDoBloco < 0 ? undefined : fimDoBloco);
  const update = bloco.match(/update public\.ai_routers r[\s\S]*?;/);
  if (!update) throw new Error("UPDATE da cura ausente do bloco da 0530 no baseline.sql");
  return update[0].replace(/;$/, "");
})();

async function curar(...roteadores: string[]): Promise<void> {
  await pool.query(`${CURA_DO_APENDICE}\n  and r.id = any($1::uuid[])`, [roteadores]);
}

async function criarRoteador(org: string, config: Record<string, unknown>): Promise<string> {
  const sessao = await criarSessao(org);
  const roteador = randomUUID();
  await pool.query(
    `insert into ai_routers (id, organization_id, name, channel_session_id, config)
     values ($1, $2, 'Roteador', $3, $4::jsonb)`,
    [roteador, org, sessao, JSON.stringify(config)],
  );
  return roteador;
}

async function configDe(roteador: string): Promise<Record<string, unknown>> {
  const { rows } = await pool.query<{ config: Record<string, unknown> }>(
    `select config from ai_routers where id = $1`,
    [roteador],
  );
  return rows[0]!.config;
}

/** Uma sessão de canal, que é o que o roteador precisa para existir. */
async function criarSessao(org: string): Promise<string> {
  const sessao = randomUUID();
  await pool.query(
    `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_secret_encrypted)
     values ($1, $2, $3, 'WORKING', '\\x00'::bytea)`,
    [sessao, org, `rot-auto-${sessao}`],
  );
  return sessao;
}

beforeAll(async () => {
  await pool.query("select 1");
});

afterAll(async () => {
  await pool.end();
});

describe("ai_routers — o classificador nasce em 'Automático'", () => {
  it("um roteador criado sem config não ganha classifier_model do banco", async () => {
    const org = await criarOrganizacao();
    const sessao = await criarSessao(org);
    const roteador = randomUUID();

    // Sem `config` no INSERT: o default da coluna é quem decide. É assim que a
    // tela e a API criam roteador (`app/api/v1/ai/routers/route.ts`).
    await pool.query(
      `insert into ai_routers (id, organization_id, name, channel_session_id)
       values ($1, $2, 'Roteador Hubiss', $3)`,
      [roteador, org, sessao],
    );

    const { rows } = await pool.query<{ config: Record<string, unknown> }>(
      `select config from ai_routers where id = $1`,
      [roteador],
    );

    expect(rows[0]!.config).not.toHaveProperty("classifier_model");
    // O resto do default sobrevive: o leitor usa `sticky`/`min_confidence` daqui.
    expect(rows[0]!.config).toMatchObject({ sticky: true, min_confidence: 0.6 });
  });

  it("o default da coluna é o da 0530, não o id do Anthropic", async () => {
    // Pergunta ao CATÁLOGO, e não ao texto: é o que o banco realmente tem.
    const { rows } = await pool.query<{ dflt: string | null }>(
      `select pg_get_expr(adbin, adrelid) as dflt
       from pg_attrdef
       where adrelid = 'public.ai_routers'::regclass
         and adnum = (select attnum from pg_attribute
                      where attrelid = 'public.ai_routers'::regclass and attname = 'config')`,
    );
    expect(rows[0]!.dflt).not.toBeNull();
    expect(rows[0]!.dflt).not.toContain("classifier_model");
  });
});

describe("a cura alcança o seed que quebrava, e só ele", () => {
  it("organização na OpenRouter: tira o seed e preserva o resto do config", async () => {
    // Linha como a 0085 a semeou, mais o que a pessoa ajustou na tela.
    const roteador = await criarRoteador(await criarOrganizacao(NA_OPENROUTER), {
      classifier_model: ID_SEMEADO,
      sticky: false,
      min_confidence: 0.85,
    });

    await curar(roteador);

    const config = await configDe(roteador);
    expect(config).not.toHaveProperty("classifier_model");
    // O resto intacto — `set config = jsonb_build_object(...)` perderia isto.
    expect(config).toMatchObject({ sticky: false, min_confidence: 0.85 });
  });

  it.each([
    ["sem settings.llm", {}],
    ["provider 'anthropic'", { llm: { provider: "anthropic" } }],
    ["provider vazio", { llm: { provider: "" } }],
    ["provider que não é texto", { llm: { provider: 5 } }],
  ])("organização Anthropic (%s): o seed funcionava e fica", async (_caso, settings) => {
    const roteador = await criarRoteador(await criarOrganizacao(settings), {
      classifier_model: ID_SEMEADO,
      sticky: true,
      min_confidence: 0.6,
    });

    await curar(roteador);

    expect(await configDe(roteador)).toMatchObject({ classifier_model: ID_SEMEADO });
  });

  it("escolha da Requesty (anthropic/claude-haiku-4-5) fica, mesmo fora do Anthropic", async () => {
    // Nunca foi seed: é modelo do catálogo da Requesty (0410), gravado pela tela
    // com o provedor junto. A cura original do PR apagava esta linha.
    const roteador = await criarRoteador(
      await criarOrganizacao({ llm: { provider: "requesty" } }),
      { classifier_model: HAIKU_DA_REQUESTY, classifier_provider: "requesty" },
    );

    await curar(roteador);

    expect(await configDe(roteador)).toMatchObject({
      classifier_model: HAIKU_DA_REQUESTY,
      classifier_provider: "requesty",
    });
  });

  it("linha com classifier_provider gravado é escolha e fica", async () => {
    // Organização na OpenRouter que escolheu, pela tela, o Haiku do Anthropic:
    // a chamada vai pelo `llmOverride` para o Anthropic e funciona.
    const roteador = await criarRoteador(await criarOrganizacao(NA_OPENROUTER), {
      classifier_model: ID_SEMEADO,
      classifier_provider: "anthropic",
    });

    await curar(roteador);

    expect(await configDe(roteador)).toMatchObject({
      classifier_model: ID_SEMEADO,
      classifier_provider: "anthropic",
    });
  });

  it("a cura é idempotente", async () => {
    const roteador = await criarRoteador(await criarOrganizacao(NA_OPENROUTER), {
      classifier_model: ID_SEMEADO,
      sticky: true,
    });

    await curar(roteador);
    const primeira = await configDe(roteador);
    await curar(roteador);

    expect(await configDe(roteador)).toEqual(primeira);
  });
});
