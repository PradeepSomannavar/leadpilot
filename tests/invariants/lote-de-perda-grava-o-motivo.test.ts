import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 3,
});

const ORG = "917e0000-0000-4000-8000-000000000917";
let funil = "";
let etapaAberta = "";
let etapaDePerda = "";
let etapaComum = "";

/** Dois negócios ABERTOS na etapa de entrada, prontos para o lote. */
async function doisNegociosAbertos(): Promise<[string, string]> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into crm_leads (organization_id, pipeline_id, stage_id, title, status)
     values ($1, $2, $3, 'Negócio A', 'open'), ($1, $2, $3, 'Negócio B', 'open')
     returning id`,
    [ORG, funil, etapaAberta],
  );
  return [rows[0]!.id, rows[1]!.id];
}

async function moverEmLote(
  ids: string[],
  etapa: string,
  motivo: string | null,
): Promise<{ rows: number }> {
  const { rows } = await pool.query(
    "select * from fn_mover_leads_em_lote($1, $2, $3, $4)",
    [ORG, ids, etapa, motivo],
  );
  return { rows: rows.length };
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, 'org-lote-perda', 'Lote LTDA', 'Lote') on conflict (id) do nothing`,
    [ORG],
  );
  const { rows: p } = await pool.query<{ id: string }>(
    `insert into crm_pipelines (organization_id, name, slug, position)
     values ($1, 'Comercial', 'comercial-lote-perda', 100) returning id`,
    [ORG],
  );
  funil = p[0]!.id;
  const etapa = async (nome: string, slug: string, pos: number, perda: boolean) => {
    const { rows } = await pool.query<{ id: string }>(
      `insert into crm_stages (organization_id, pipeline_id, name, slug, position, is_lost)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [ORG, funil, nome, slug, pos, perda],
    );
    return rows[0]!.id;
  };
  etapaAberta = await etapa("Income", "entrada-lote", 1, false);
  etapaComum = await etapa("Negociando", "negociando-lote", 2, false);
  etapaDePerda = await etapa("Lost", "perdido-lote", 3, true);
});

afterAll(async () => {
  await pool.query("delete from organizations where id = $1", [ORG]);
  await pool.end();
});

describe("o lote para uma etapa de PERDA", () => {
  it("SEM motivo, o banco recusa o lote inteiro — 23514, a CHECK", async () => {
    const ids = await doisNegociosAbertos();
    await expect(moverEmLote(ids, etapaDePerda, null)).rejects.toMatchObject({
      code: "23514",
      constraint: "crm_leads_lost_reason_required",
    });

    // E a transação única cumpriu a promessa: NENHUM dos dois se moveu.
    const { rows } = await pool.query<{ n: string }>(
      "select count(*) as n from crm_leads where id = any($1) and stage_id = $2",
      [ids, etapaAberta],
    );
    expect(Number(rows[0]!.n)).toBe(2);
  });

  it("COM motivo, os dois se movem e o motivo fica gravado na MESMA escrita", async () => {
    const ids = await doisNegociosAbertos();
    const r = await moverEmLote(ids, etapaDePerda, "price");
    expect(r.rows).toBe(2);

    const { rows } = await pool.query<{ status: string; lost_reason: string; closed_at: string }>(
      "select status, lost_reason, closed_at from crm_leads where id = any($1) order by title",
      [ids],
    );
    expect(rows).toHaveLength(2);
    for (const linha of rows) {
      expect(linha.status).toBe("lost");
      expect(linha.lost_reason).toBe("price");
      expect(linha.closed_at).not.toBeNull();
    }
  });

  it("motivo fora do vocabulário do funil é recusado — 22023 `lost_reason_invalid`", async () => {
    // Quando a coluna ENTRA na escrita, `trg_validate_lost_reason_required`
    // dispara e confere o valor. É a recusa que a rota traduz em 422.
    const ids = await doisNegociosAbertos();
    await expect(moverEmLote(ids, etapaDePerda, "moved_to_pipeline_X")).rejects.toMatchObject({
      code: "22023",
    });
  });

  it("motivo estendido pelo FUNIL passa (o vocabulário não é só o canônico)", async () => {
    await pool.query(
      `update crm_pipelines set settings = jsonb_set(coalesce(settings, '{}'::jsonb),
         '{lost_reasons}', '["achou_mais_perto"]'::jsonb) where id = $1`,
      [funil],
    );
    const ids = await doisNegociosAbertos();
    const r = await moverEmLote(ids, etapaDePerda, "achou_mais_perto");
    expect(r.rows).toBe(2);
    const { rows } = await pool.query<{ lost_reason: string }>(
      "select lost_reason from crm_leads where id = $1",
      [ids[0]],
    );
    expect(rows[0]!.lost_reason).toBe("achou_mais_perto");
  });
});

describe("o lote para uma etapa COMUM", () => {
  it("sem motivo, move normalmente — o caminho em que `$4` sobra no texto do format", async () => {
    const ids = await doisNegociosAbertos();
    const r = await moverEmLote(ids, etapaComum, null);
    expect(r.rows).toBe(2);

    const { rows } = await pool.query<{ status: string; lost_reason: string | null; pos: string }>(
      `select status, lost_reason, position_in_stage as pos from crm_leads
        where id = any($1) order by position_in_stage`,
      [ids],
    );
    expect(rows.map((l) => l.status)).toEqual(["open", "open"]);
    expect(rows.map((l) => l.lost_reason)).toEqual([null, null]);
    // Posições DISTINTAS — a razão de existir da 0209, que a 0263 não pode ter
    // quebrado ao acrescentar a coluna condicional à lista do `update`.
    expect(new Set(rows.map((l) => l.pos)).size).toBe(2);
  });

  it("o motivo APOSENTADO do card não é revalidado quando o lote não manda motivo", async () => {
    const vocabulario = async (motivos: string[]) =>
      pool.query(
        `update crm_pipelines set settings = jsonb_set(coalesce(settings, '{}'::jsonb),
           '{lost_reasons}', $2::jsonb) where id = $1`,
        [funil, JSON.stringify(motivos)],
      );

    await vocabulario(["achou_mais_perto"]);
    const ids = await doisNegociosAbertos();
    await moverEmLote(ids, etapaDePerda, "achou_mais_perto");
    await vocabulario([]); // o dono tirou esse motivo da configuração

    const r = await moverEmLote(ids, etapaDePerda, null);
    expect(r.rows).toBe(2);
    const { rows } = await pool.query<{ lost_reason: string }>(
      "select lost_reason from crm_leads where id = any($1)",
      [ids],
    );
    expect(rows.map((l) => l.lost_reason)).toEqual(["achou_mais_perto", "achou_mais_perto"]);

    const abertos = await doisNegociosAbertos();
    await expect(moverEmLote(abertos, etapaDePerda, "achou_mais_perto")).rejects.toMatchObject({
      code: "22023",
    });
  });
});
