import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`,
  max: 2,
});

const ORG_BILLING = "7e0b0000-0000-4000-8000-0000000000c0";
const ORG_NOTICE = "7e0b0000-0000-4000-8000-0000000000a0";
const ACTOR = "7e0b1111-0000-4000-8000-0000000000ff";
const SLUG = "exclusao-recusa-cobranca";
const REASON = "motivo suficientemente longo";

beforeAll(async () => {
  for (const [id, slug] of [
    [ORG_BILLING, SLUG],
    [ORG_NOTICE, "exclusao-recusa-cobranca-aviso"],
  ] as const) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, $2, $3, $3) on conflict (id) do nothing`,
      [id, slug, `Exclusão ${slug}`],
    );
  }

  await pool.query(
    `update organizations set status = 'suspended', suspended_kind = 'cobranca',
            suspended_at = now(), suspended_reason = 'cobrança em aberto'
      where id = $1`,
    [ORG_BILLING],
  );
});

afterAll(async () => {
  await pool.query("delete from organizations where id = any($1)", [[ORG_BILLING, ORG_NOTICE]]);
  await pool.query("delete from api_audit_log where resource_id = $1", [ORG_BILLING]);
  await pool.end();
});

describe("fn_excluir_organizacao refuses suspension due to charges", () => {
  it("control: the organization is suspended due to charges", async () => {
    const { rows } = await pool.query<{ status: string; suspended_kind: string }>(
      "select status, suspended_kind from organizations where id = $1",
      [ORG_BILLING],
    );
    expect(rows[0]).toEqual({ status: "suspended", suspended_kind: "cobranca" });
  });

  it("PT409organization_com_cobranca_pendente, and the organization is still there", async () => {
    let error: { code?: string; message?: string } | null = null;
    try {
      await pool.query("select public.fn_excluir_organizacao($1, $2, $3, $4)", [
        ORG_BILLING,
        ACTOR,
        SLUG,
        REASON,
      ]);
    } catch (e) {
      error = e as { code?: string; message?: string };
    }
    expect(error?.code).toBe("PT409");
    expect(error?.message).toBe("organizacao_com_cobranca_pendente");

    const { rows } = await pool.query<{ n: string }>(
      "select count(*) as n from organizations where id = $1",
      [ORG_BILLING],
    );
    expect(Number(rows[0]!.n)).toBe(1);
    const lapide = await pool.query(
      "select 1 from api_audit_log where action = 'organization.deleted' and resource_id = $1",
      [ORG_BILLING],
    );
    expect(lapide.rowCount).toBe(0);
  });
});

describe("agent_inbox_items accepts email_de_login_exchanged", () => {
  it("the insertion that the email exchange route makes goes through CHECK", async () => {
    const { rows } = await pool.query<{ kind: string }>(
      `insert into agent_inbox_items (organization_id, kind, severity, title, body)
       values ($1, 'email_de_login_trocado', 'warn',
               'E-mail de login trocado pelo administrador da plataforma',
               'O e-mail de login de uma pessoa da equipe foi trocado.')
       returning kind`,
      [ORG_NOTICE],
    );
    expect(rows[0]!.kind).toBe("email_de_login_trocado");
  });

  it("control: a kind outside the vocabulary remains refused", async () => {
    await expect(
      pool.query(
        `insert into agent_inbox_items (organization_id, kind, title) values ($1, 'kind_inexistente', 't')`,
        [ORG_NOTICE],
      ),
    ).rejects.toThrow(/agent_inbox_items_kind_check/);
  });
});

describe("fn_excluir_organizacao: administrative suspension over the charge does not release", () => {
  const ORG_SWITCH = "7e0b0000-0000-4000-8000-0000000000c1";
  const ORG_NEW_EPISODE = "7e0b0000-0000-4000-8000-0000000000c2";

  const ACTOR_REAL = "7e0b1111-0000-4000-8000-0000000000fe";
  const PLAN_SWITCH = "7e0b0000-0000-4000-8000-0000000000c9";
  const suspend = (org: string, kind: string) =>
    pool.query("select public.fn_suspender_organizacao($1, $2, 'motivo do teste', null) as r", [org, kind]);

  beforeAll(async () => {
    await pool.query(
      `insert into auth.users (id, email) values ($1, 'exclusao-troca@invariant.test') on conflict (id) do nothing`,
      [ACTOR_REAL],
    );
    for (const [id, slug] of [
      [ORG_SWITCH, "exclusao-troca-de-rotulo"],
      [ORG_NEW_EPISODE, "exclusao-novo-episodio"],
    ] as const) {
      await pool.query(
        `insert into organizations (id, slug, legal_name, display_name)
         values ($1, $2, $3, $3) on conflict (id) do nothing`,
        [id, slug, `Exclusão ${slug}`],
      );
    }
    await pool.query(
      `insert into cobranca_planos (id, nome, preco_cents, intervalo)
       values ($1, 'Plano da troca de rótulo', 9900, 'mes') on conflict (id) do nothing`,
      [PLAN_SWITCH],
    );
    for (const id of [ORG_SWITCH, ORG_NEW_EPISODE]) {
      await pool.query(
        `insert into cobranca_assinaturas (organization_id, plano_id, estado)
         values ($1, $2, 'em_atraso') on conflict (organization_id) do nothing`,
        [id, PLAN_SWITCH],
      );
    }
  });

  afterAll(async () => {
    await pool.query("delete from cobranca_assinaturas where organization_id = any($1)", [[ORG_SWITCH, ORG_NEW_EPISODE]]);
    await pool.query("delete from organizations where id = any($1)", [[ORG_SWITCH, ORG_NEW_EPISODE]]);
    await pool.query("delete from cobranca_planos where id = $1", [PLAN_SWITCH]);
    await pool.query("delete from api_audit_log where resource_id = any($1)", [[ORG_SWITCH, ORG_NEW_EPISODE]]);
    await pool.query("delete from auth.users where id = $1", [ACTOR_REAL]);
  });

  it("charge → administrative /suspend changes the type, and the deletion continues to be refused (PT409)", async () => {
    const byBilling = await suspend(ORG_SWITCH, "cobranca");


    expect(byBilling.rows[0]!.r).toMatchObject({ changed: true });
    const change = await suspend(ORG_SWITCH, "administrativa");
    expect(change.rows[0]!.r).toMatchObject({ changed: true });
    const { rows } = await pool.query<{ suspended_kind: string }>(
      "select suspended_kind from organizations where id = $1",
      [ORG_SWITCH],
    );

    expect(rows[0]!.suspended_kind).toBe("administrativa");

    await expect(
      pool.query("select public.fn_excluir_organizacao($1, $2, $3, $4)", [
        ORG_SWITCH,
        ACTOR_REAL,
        "exclusao-troca-de-rotulo",
        REASON,
      ]),
    ).rejects.toMatchObject({ code: "PT409", message: "organizacao_com_cobranca_pendente" });
    const { rows: still } = await pool.query("select 1 from organizations where id = $1", [ORG_SWITCH]);
    expect(still).toHaveLength(1);
  });

  it("control: charge resolved (reactivated) and administrative suspension NEW — exclusion continues", async () => {
    expect((await suspend(ORG_NEW_EPISODE, "cobranca")).rows[0]!.r).toMatchObject({ changed: true });
    await pool.query("select public.fn_reativar_organizacao($1, 'cobranca', null)", [ORG_NEW_EPISODE]);
    await suspend(ORG_NEW_EPISODE, "administrativa");
    const { rows } = await pool.query<{ r: { slug: string } }>(
      "select public.fn_excluir_organizacao($1, $2, $3, $4) as r",
      [ORG_NEW_EPISODE, ACTOR_REAL, "exclusao-novo-episodio", REASON],
    );
    expect(rows[0]!.r.slug).toBe("exclusao-novo-episodio");
  });
});

describe("fn_excluir_organizacao: company suspended by administrator with live signature", () => {
  const ORG_LIVE = "7e0b0000-0000-4000-8000-0000000000d0";
  const PLAN = "7e0b0000-0000-4000-8000-0000000000d1";
  const ACTOR_REAL = "7e0b1111-0000-4000-8000-0000000000fd";
  const SLUG_LIVE = "exclusao-assinatura-viva";

  beforeAll(async () => {
    await pool.query(
      `insert into auth.users (id, email) values ($1, 'exclusao-viva@invariant.test') on conflict (id) do nothing`,
      [ACTOR_REAL],
    );
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, $2, 'Exclusão viva', 'Exclusão viva') on conflict (id) do nothing`,
      [ORG_LIVE, SLUG_LIVE],
    );
    await pool.query(
      `update organizations set status = 'suspended', suspended_kind = 'administrativa',
              suspended_at = now(), suspended_reason = 'contrato encerrado'
        where id = $1`,
      [ORG_LIVE],
    );
    await pool.query(
      `insert into cobranca_planos (id, nome, preco_cents, intervalo)
       values ($1, 'Plano da exclusão', 9900, 'mes') on conflict (id) do nothing`,
      [PLAN],
    );
    await pool.query(
      `insert into cobranca_assinaturas
         (organization_id, plano_id, estado, provedor, provedor_cliente_id, modo, assinaturas_vivas, cancela_no_fim)
       values ($1, $2, 'ativa', 'stripe', 'cus_exclusao_viva', 'teste', 1, false)
       on conflict (organization_id) do nothing`,
      [ORG_LIVE, PLAN],
    );
  });

  afterAll(async () => {
    await pool.query("delete from cobranca_assinaturas where organization_id = $1", [ORG_LIVE]);
    await pool.query("delete from organizations where id = $1", [ORG_LIVE]);
    await pool.query("delete from cobranca_planos where id = $1", [PLAN]);
    await pool.query("delete from api_audit_log where resource_id = $1", [ORG_LIVE]);
    await pool.query("delete from auth.users where id = $1", [ACTOR_REAL]);
  });

  it("PT409organization_com_assinatura_viva, the company remains and the tombstone is undone", async () => {
    await expect(
      pool.query("select public.fn_excluir_organizacao($1, $2, $3, $4)", [ORG_LIVE, ACTOR_REAL, SLUG_LIVE, REASON]),
    ).rejects.toMatchObject({ code: "PT409", message: "organizacao_com_assinatura_viva" });
    const { rows } = await pool.query("select 1 from organizations where id = $1", [ORG_LIVE]);
    expect(rows).toHaveLength(1);
    const lapide = await pool.query(
      "select 1 from api_audit_log where action = 'organization.deleted' and resource_id = $1",
      [ORG_LIVE],
    );
    expect(lapide.rowCount).toBe(0);
  });
});
