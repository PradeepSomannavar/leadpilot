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

const ORG = "7e0a0000-0000-4000-8000-00000000000a";
const ORG_B = "7e0a0000-0000-4000-8000-00000000000b";
const ORG_X = "7e0a0000-0000-4000-8000-0000000000ee";
const USER = "7e0a1111-0000-4000-8000-00000000000a";
const USER_ONLY_X = "7e0a1111-0000-4000-8000-0000000000e1";
const USER_X_E_B = "7e0a1111-0000-4000-8000-0000000000e2";
const ADMIN_PLAT = "7e0a1111-0000-4000-8000-0000000000ff";
const SESS_X = "7e0a2222-0000-4000-8000-0000000000ee";

async function createUser(id: string, tag: string): Promise<void> {
  await pool.query(
    `insert into auth.users (id, email) values ($1, $2) on conflict (id) do nothing`,
    [id, `gestao-tenants-${tag}@invariant.test`],
  );
}

async function createOrg(id: string, slug: string): Promise<void> {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name)
     values ($1, $2, $3, $3) on conflict (id) do nothing`,
    [id, slug, `Gestao ${slug}`],
  );
}

async function link(user: string, org: string, role = "admin"): Promise<void> {
  await pool.query(
    `insert into user_organizations (user_id, organization_id, role, accepted_at)
     values ($1, $2, $3, now()) on conflict do nothing`,
    [user, org, role],
  );
}


async function userLocal<T extends pg.QueryResultRow>(
  userId: string,
  query: string,
  params: unknown[] = [],
): Promise<T[]> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role authenticated");
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: userId, role: "authenticated" }),
    ]);
    const { rows } = await client.query<T>(query, params);
    return rows;
  } finally {
    await client.query("rollback");
    client.release();
  }
}

async function status(org: string, s: "active" | "suspended"): Promise<void> {
  await pool.query("update organizations set status = $2 where id = $1", [org, s]);
}

beforeAll(async () => {
  for (const [id, tag] of [
    [USER, "a"],
    [USER_ONLY_X, "so-x"],
    [USER_X_E_B, "x-e-b"],
    [ADMIN_PLAT, "plataforma"],
  ] as const) {
    await createUser(id, tag);
  }
  await createOrg(ORG, "gestao-tenants-a");
  await createOrg(ORG_B, "gestao-tenants-b");
  await link(USER, ORG);
  await pool.query(
    `insert into contacts (organization_id, display_name) values ($1, 'Contato da A')`,
    [ORG],
  );
});

afterAll(async () => {
  await pool.query("delete from organizations where id = any($1)", [[ORG, ORG_B, ORG_X]]);
  await pool.query("delete from api_audit_log where resource_id = $1", [ORG_X]);
  await pool.query("delete from api_audit_log where action like 'lgpd.%' and actor_user_id = $1", [USER_ONLY_X]);

  await pool.query("delete from platform_admins where user_id = $1", [ADMIN_PLAT]);
  await pool.query("delete from auth.users where id = any($1)", [
    [USER, USER_ONLY_X, USER_X_E_B, ADMIN_PLAT],
  ]);
  await pool.end();
});

describe("fn_excluir_organizacao", () => {
  beforeAll(async () => {
    await createOrg(ORG_X, "gestao-tenants-x");
    await link(USER_ONLY_X, ORG_X);
    await link(USER_X_E_B, ORG_X, "agent");
    await link(USER_X_E_B, ORG_B, "agent");
    await createUser(ADMIN_PLAT, "plataforma");
    await pool.query(
      `insert into platform_admins (user_id, granted_by, scope, reason)
       values ($1, $1, 'full', 'invariante de gestão de tenants')
       on conflict (user_id) do nothing`,
      [ADMIN_PLAT],
    );
    await link(ADMIN_PLAT, ORG_X, "admin");



    await pool.query(
      `insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
       values ($1, $2, 'gestao-tenants-x', '\\x00'::bytea) on conflict (id) do nothing`,
      [SESS_X, ORG_X],
    );
    await pool.query(
      `do $seed$
       declare v_contact uuid; v_conv uuid; v_agent uuid; v_pipe uuid; v_stage uuid;
       begin
         insert into contacts (organization_id, display_name) values ('${ORG_X}', 'Contato X')
           returning id into v_contact;
         insert into conversations (organization_id, contact_id, channel_session_id)
           values ('${ORG_X}', v_contact, '${SESS_X}') returning id into v_conv;
         insert into messages (organization_id, conversation_id, channel_session_id, contact_id, type, direction, body)
           values ('${ORG_X}', v_conv, '${SESS_X}', v_contact, 'text', 'inbound', 'oi');
         insert into ai_agents (organization_id, name, kind, system_prompt, model)
           values ('${ORG_X}', 'Agente X', 'mcp_agent', 'oi', 'claude-sonnet-4-6') returning id into v_agent;
         select id into v_pipe from crm_pipelines where organization_id = '${ORG_X}' limit 1;
         select id into v_stage from crm_stages where pipeline_id = v_pipe order by position limit 1;
         insert into crm_leads (organization_id, pipeline_id, stage_id, title, contact_id, owner_kind, owner_agent_id)
           values ('${ORG_X}', v_pipe, v_stage, 'Lead da IA', v_contact, 'ai', v_agent);
         insert into lgpd_requests (organization_id, request_type, source, due_at)
           values ('${ORG_X}', 'data_request', 'manual', now() + interval '7 days');
       end $seed$`,
    );
    await pool.query(
      `insert into webhook_events_log (organization_id, channel_session_id, raw_body)
       values ($1, $2, '{"telefone":"5511999999999"}')`,
      [ORG_X, SESS_X],
    );
  });

  beforeAll(async () => {
    await pool.query(
      `insert into api_audit_log (organization_id, actor_user_id, action, resource_type, resource_id, created_at)
       values ($1, $2, 'lgpd.redact_executed', 'contact', gen_random_uuid(), now() - interval '3 days'),
              ($1, $2, 'lgpd.export_generated', 'contact', gen_random_uuid(), now() - interval '1 day')`,
      [ORG_X, USER_ONLY_X],
    );
  });

  it("control: the scenario has a lead with an AI owner and a webhook without FK — without this the case measures nothing", async () => {
    const { rows } = await pool.query<{ leads_ia: string; webhooks: string }>(
      `select (select count(*) from crm_leads where organization_id = $1 and owner_kind = 'ai') as leads_ia,
              (select count(*) from webhook_events_log where organization_id = $1) as webhooks`,
      [ORG_X],
    );
    expect(Number(rows[0]!.leads_ia)).toBe(1);
    expect(Number(rows[0]!.webhooks)).toBe(1);
  });

  it("is not executable by a logged in user (nor by the platform admin)", async () => {
    await expect(
      userLocal(ADMIN_PLAT, "select public.fn_excluir_organizacao($1, $2, $3, $4)", [
        ORG_X,
        ADMIN_PLAT,
        "gestao-tenants-x",
        "motivo suficientemente longo",
      ]),
    ).rejects.toThrow(/permission denied/i);
  });

  it("ACTIVE organization refuses — exclusion requires suspension before", async () => {
    await status(ORG_X, "active");
    await expect(
      pool.query("select public.fn_excluir_organizacao($1, $2, $3, $4)", [
        ORG_X,
        ADMIN_PLAT,
        "gestao-tenants-x",
        "motivo suficientemente longo",
      ]),
    ).rejects.toThrow(/organizacao_nao_suspensa/);
  });

  it("refuses confirmation that it is not the slug", async () => {
    await status(ORG_X, "suspended");
    await expect(
      pool.query("select public.fn_excluir_organizacao($1, $2, $3, $4)", [
        ORG_X,
        ADMIN_PLAT,
        "outro-slug",
        "motivo suficientemente longo",
      ]),
    ).rejects.toThrow(/organizacao_confirmacao_divergente/);
  });

  it("delete everything, save the tombstone and only point out the logins that were left without organization", async () => {
    await status(ORG_X, "suspended");
    const { rows } = await pool.query<{ r: Record<string, unknown> }>(
      "select public.fn_excluir_organizacao($1, $2, $3, $4, 'req-invariante') as r",
      [ORG_X, ADMIN_PLAT, "gestao-tenants-x", "encerramento de contrato — invariante"],
    );
    const r = rows[0]!.r as { usuarios_removiveis: string[]; membros: string[] };


    expect(r.usuarios_removiveis).toEqual([USER_ONLY_X]);
    expect(new Set(r.membros)).toEqual(new Set([USER_ONLY_X, USER_X_E_B, ADMIN_PLAT]));

    const surplus = await pool.query<{ org: string; webhooks: string; b: string }>(
      `select (select count(*) from organizations where id = $1) as org,
              (select count(*) from webhook_events_log where organization_id = $1) as webhooks,
              (select count(*) from user_organizations where user_id = $2 and organization_id = $3) as b`,
      [ORG_X, USER_X_E_B, ORG_B],
    );
    expect(surplus.rows[0]!.org).toBe("0");
    expect(surplus.rows[0]!.webhooks).toBe("0");

    expect(surplus.rows[0]!.b).toBe("1");

    const lapide = await pool.query<{
      organization_id: string | null;
      metadata: Record<string, unknown>;
    }>(
      `select organization_id, metadata from api_audit_log
        where action = 'organization.deleted' and resource_id = $1`,
      [ORG_X],
    );
    expect(lapide.rows).toHaveLength(1);
    expect(lapide.rows[0]!.organization_id).toBeNull();
    expect(lapide.rows[0]!.metadata.slug).toBe("gestao-tenants-x");

    expect(lapide.rows[0]!.metadata.lgpd_requests as unknown[]).toHaveLength(1);
  });

  it("the tombstone delimits the trail that lost the org: member ids, row count and range", async () => {
    const { rows } = await pool.query<{ metadata: Record<string, unknown> }>(
      `select metadata from api_audit_log where action = 'organization.deleted' and resource_id = $1`,
      [ORG_X],
    );
    const m = rows[0]!.metadata as {
      membros: string[];
      auditoria: { linhas: number; primeira_em: string; ultima_em: string };
    };
    expect(new Set(m.membros)).toEqual(new Set([USER_ONLY_X, USER_X_E_B, ADMIN_PLAT]));

    expect(m.auditoria.linhas).toBeGreaterThanOrEqual(2);
    expect(new Date(m.auditoria.primeira_em).getTime()).toBeLessThan(new Date(m.auditoria.ultima_em).getTime());


    const trail = await pool.query<{ n: string }>(
      `select count(*) as n from api_audit_log
        where organization_id is null and action like 'lgpd.%'
          and actor_user_id = any($1::uuid[]) and created_at between $2 and $3`,
      [m.membros, m.auditoria.primeira_em, m.auditoria.ultima_em],
    );
    expect(Number(trail.rows[0]!.n)).toBe(2);
  });



  it("the tombstone keeps the external inventory without secret, and fn_logins_sem_vinculo redoes the login ruler", async () => {
    const { rows } = await pool.query<{ metadata: Record<string, unknown> }>(
      `select metadata from api_audit_log where action = 'organization.deleted' and resource_id = $1`,
      [ORG_X],
    );
    const inv = rows[0]!.metadata.inventario_externo as {
      canais: Array<Record<string, unknown>>;
      nuvemshop_store_id: string | null;
    };
    expect(inv.canais).toHaveLength(1);
    expect(inv.canais[0]).toMatchObject({ id: SESS_X, waha_session_name: "gestao-tenants-x" });
    expect(JSON.stringify(inv)).not.toMatch(/token|secret|encrypted/i);
    expect(inv.nuvemshop_store_id).toBeNull();

    const members = rows[0]!.metadata.membros as string[];
    const r = await pool.query<{ u: string[] }>("select public.fn_logins_sem_vinculo($1::uuid[]) as u", [members]);
    expect(r.rows[0]!.u).toEqual([USER_ONLY_X]);
    await expect(
      userLocal(USER, "select public.fn_logins_sem_vinculo($1::uuid[])", [members]),
    ).rejects.toThrow(/permission denied/i);
  });

  it("non-existent organization is refused with PT404", async () => {
    await expect(
      pool.query("select public.fn_excluir_organizacao($1, $2, $3, $4)", [
        ORG_X,
        ADMIN_PLAT,
        "gestao-tenants-x",
        "motivo suficientemente longo",
      ]),
    ).rejects.toMatchObject({ code: "PT404" });
  });
});

describe("fn_arquivos_da_organizacao", () => {
  it("it's just the server", async () => {
    await expect(
      userLocal(USER, "select * from public.fn_arquivos_da_organizacao($1)", [ORG]),
    ).rejects.toThrow(/permission denied/i);
  });

  it("page per cursor (bucket, name): every file in the org once, none again, ceiling of 1000", async () => {
    await pool.query(
      `insert into storage.buckets (id, name) values ('gt-a', 'gt-a'), ('gt-b', 'gt-b') on conflict (id) do nothing`,
    );
    await pool.query(
      `insert into storage.objects (bucket_id, name)
       select case when g % 2 = 0 then 'gt-a' else 'gt-b' end, $1 || '/p/' || lpad(g::text, 5, '0')
         from generate_series(1, 1005) g`,
      [ORG],
    );
    await pool.query(`insert into storage.objects (bucket_id, name) values ('gt-a', $1 || '/alheio')`, [ORG_B]);
    try {
      const seen: string[] = [];
      const cursor: { apos: { bucket_id: string; name: string } | null } = { apos: null };
      for (let voltas = 0; voltas < 20; voltas++) {
        const { rows }: { rows: Array<{ bucket_id: string; name: string }> } = await pool.query(
          "select * from public.fn_arquivos_da_organizacao($1, $2, $3, 300)",
          [ORG, cursor.apos?.bucket_id ?? null, cursor.apos?.name ?? null],
        );
        seen.push(...rows.map((r) => `${r.bucket_id}:${r.name}`));
        if (rows.length < 300) break;
        cursor.apos = rows[rows.length - 1]!;
      }
      expect(seen).toHaveLength(1005);
      expect(new Set(seen).size).toBe(1005);
      expect(seen.some((v) => v.includes(ORG_B))).toBe(false);

      const limit = await pool.query("select * from public.fn_arquivos_da_organizacao($1, null, null, 5000)", [ORG]);
      expect(limit.rowCount).toBe(1000);
    } finally {
      await pool.query("delete from storage.objects where bucket_id in ('gt-a', 'gt-b')");
      await pool.query("delete from storage.buckets where id in ('gt-a', 'gt-b')");
    }
  });
});
