import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import {
  checkPublishedAgent,
  checkCampaigns,
  checkPathCoverage,
  checkDenyByDefault,
  checkConversationImpact,
  checkWritePlan,
  checkEligibilityQuery,
  checkReplyAuthorization,
  checkSchema0203,
  type ActivationContext,
} from "../../scripts/lib/gate-activation";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER não setado — rode via scripts/test-db.sh");
const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:${PORT}/postgres`, max: 2 });

const P = "d1a7e000-0000-4000-8000-0000000000";
const ORG = `${P}01`;
const CHANNEL = `${P}02`;
const OTHERCANAL = `${P}03`;
const AGENT = `${P}04`;
const VERSION = `${P}05`;
const PIPE = `${P}06`;
const STAGE = `${P}07`;
const WSRC = `${P}08`;

const CT_AUTHORIZED = `${P}10`;
const CTNOTAUTORIZADO = `${P}11`;
const CT_OLD = `${P}12`;
const CT_HANDOFF = `${P}13`;

const CV_AUTHORIZED = `${P}20`;
const CVNOTAUTORIZADO = `${P}21`;
const CV_OLD = `${P}22`;
const CV_HANDOFF = `${P}23`;

async function q(text: string, params: unknown[] = []): Promise<Array<Record<string, unknown>>> {
  return (await pool.query(text, params)).rows;
}

function ctx(over: Partial<ActivationContext> = {}): ActivationContext {
  return {
    pool: { query: (t, p) => pool.query(t, p as unknown[]) },
    organizationId: ORG,
    channelSessionId: CHANNEL,
    channelMetadata: {},
    raiz: process.cwd(),
    ttlMs: 21 * 86_400_000,
    alvoModo: "allowlist",
    rollback: false,
    opcoes: { permitirSemAgente: false, campanhasPerigosasOk: false, tamAmostra: 25 },
    ...over,
  };
}

beforeAll(async () => {
  await q(
    `insert into organizations (id, slug, legal_name, display_name, settings)
       values ($1,'gate-ativ','Gate Ativ','Gate Ativ','{}'::jsonb) on conflict do nothing`,
    [ORG],
  );
  for (const [id, name] of [
    [CHANNEL, "gate-ativ-canal"],
    [OTHERCANAL, "gate-ativ-outro"],
  ] as const) {
    await q(
      `do $$ begin
         insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
           values ('${id}', '${ORG}', '${name}', '\\x00'::bytea);
       exception when unique_violation then null; end $$`,
    );
  }
  await q(
    `insert into ai_agents (id, organization_id, name, system_prompt) values ($1,$2,'Agente Gate','sp') on conflict (id) do nothing`,
    [AGENT, ORG],
  );
  await q(
    `insert into ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status, published_at)
       values ($1,$2,$3,1,'sp','anthropic','anthropic/claude-sonnet-4-6',$4,'published',now())
       on conflict (id) do nothing`,
    [VERSION, ORG, AGENT, CHANNEL],
  );
  await q(`update ai_agents set published_version_id = $2 where id = $1`, [AGENT, VERSION]);
  await q(`insert into crm_pipelines (id, organization_id, name, slug) values ($1,$2,'P','gate-p') on conflict do nothing`, [PIPE, ORG]);
  await q(
    `insert into crm_stages (id, organization_id, pipeline_id, name, slug, position) values ($1,$2,$3,'S','gate-s',1000) on conflict do nothing`,
    [STAGE, ORG, PIPE],
  );


  const now = Date.now();
  await q(
    `insert into contacts (id, organization_id, display_name, ai_authorized_at, ai_authorized_reason, created_at)
       values
         ($1,$5,'Autorizado',   now(),                              'respondi:form-1:sub-1', now()),
         ($2,$5,'Nao autorizado', null,                              null,                    now()),
         ($3,$5,'Antigo',         null,                              null,                    to_timestamp(${Math.floor(now / 1000) - 400 * 86400})),
         ($4,$5,'Handoff',        null,                              null,                    now())
       on conflict (id) do update set ai_authorized_at = excluded.ai_authorized_at, ai_authorized_reason = excluded.ai_authorized_reason`,
    [CT_AUTHORIZED, CTNOTAUTORIZADO, CT_OLD, CT_HANDOFF, ORG],
  );
  await q(`update contacts set force_human = true where id = $1`, [CT_HANDOFF]);


  for (const [cv, ct] of [
    [CV_AUTHORIZED, CT_AUTHORIZED],
    [CVNOTAUTORIZADO, CTNOTAUTORIZADO],
    [CV_OLD, CT_OLD],
    [CV_HANDOFF, CT_HANDOFF],
  ] as const) {
    await q(
      `insert into conversations (id, organization_id, contact_id, channel_session_id, status, last_inbound_at, last_message_at)
         values ($1,$2,$3,$4,'open', now(), now()) on conflict do nothing`,
      [cv, ORG, ct, CHANNEL],
    );
  }
});

afterAll(async () => {
  await q(`delete from conversations where organization_id = $1`, [ORG]);
  await q(`update ai_agents set published_version_id = null where organization_id = $1`, [ORG]);
  await q(`delete from ai_agent_versions where organization_id = $1`, [ORG]);
  await q(`delete from ai_agents where organization_id = $1`, [ORG]);
  await q(`delete from webhook_sources where organization_id = $1`, [ORG]);
  await q(`delete from crm_stages where organization_id = $1`, [ORG]);
  await q(`delete from crm_pipelines where organization_id = $1`, [ORG]);
  await q(`delete from contacts where organization_id = $1`, [ORG]);
  await q(`delete from channel_sessions where organization_id = $1`, [ORG]);
  await q(`delete from organizations where id = $1`, [ORG]);
  await pool.end();
});

describe("enable-gate preflight against real Postgres", () => {
  it("checkSchema0203 · PASS (0203 is in the baseline)", async () => {
    const r = await checkSchema0203(ctx());
    expect(r.status).toBe("PASS");
  });

  it("checkQueryEligibility · PASS and run the rule in a real conversation", async () => {
    const r = await checkEligibilityQuery(ctx());
    expect(r.status).toBe("PASS");
    expect(r.linhas?.join("\n")).toMatch(/query base .* resolveu/);
    expect(r.linhas?.join("\n")).toMatch(/conversa real .*com allowlist/);
  });

  it("checkAgentePublicado · PASS when there is a version published on the channel", async () => {
    expect((await checkPublishedAgent(ctx())).status).toBe("PASS");
  });

  it("checkAgentPublished · FAIL on an agentless channel, WARN with --allow-agentless", async () => {
    expect((await checkPublishedAgent(ctx({ channelSessionId: OTHERCANAL }))).status).toBe("FAIL");
    const warn = await checkPublishedAgent(
      ctx({ channelSessionId: OTHERCANAL, opcoes: { permitirSemAgente: true, campanhasPerigosasOk: false, tamAmostra: 25 } }),
    );
    expect(warn.status).toBe("WARN");
  });

  it("checkImpactoConversas · correct account who loses/keeps/already blocked", async () => {
    const r = await checkConversationImpact(ctx());


    expect(r.detalhe).toMatch(/^2 conversa\(s\) deixam de ser atendidas/);
    expect(r.detalhe).toMatch(/1 seguem elegíveis/);
    expect(r.detalhe).toMatch(/1 já não recebiam IA hoje/);
  });

  it("checkImpactoConversas · sees 'AI with owner' mode (#3967): human owner + mode on remains eligible", async () => {
    const OWNER = `${P}30`;
    await q(`insert into auth.users (id, email) values ($1, 'gate-ativ-dono@invariant.test') on conflict (id) do nothing`, [OWNER]);
    await q(
      `insert into user_organizations (user_id, organization_id, role, accepted_at) values ($1,$2,'agent',now())
         on conflict do nothing`,
      [OWNER, ORG],
    );
    try {
      await q(`update conversations set assignee_kind = 'user', assigned_to_user_id = $2 where id = $1`, [CV_AUTHORIZED, OWNER]);

      const withoutModo = await checkConversationImpact(ctx());
      expect(withoutModo.detalhe).toMatch(/0 seguem elegíveis/);
      expect(withoutModo.detalhe).toMatch(/2 já não recebiam IA hoje/);

      await q(`update conversations set metadata = jsonb_build_object('ai_com_dono', true) where id = $1`, [CV_AUTHORIZED]);
      const withModo = await checkConversationImpact(ctx());
      expect(withModo.detalhe).toMatch(/1 seguem elegíveis/);
      expect(withModo.detalhe).toMatch(/1 já não recebiam IA hoje/);
    } finally {
      await q(
        `update conversations set assignee_kind = null, assigned_to_user_id = null, metadata = '{}'::jsonb where id = $1`,
        [CV_AUTHORIZED],
      );
      await q(`delete from user_organizations where user_id = $1`, [OWNER]);
      await q(`delete from auth.users where id = $1`, [OWNER]);
    }
  });

  it("checkDenyByDefault · old contact and simulations DO NOT authorize; PASS", async () => {
    const r = await checkDenyByDefault(ctx());
    expect(r.status).toBe("PASS");
    expect(r.linhas?.join("\n")).toMatch(/não autorizado \(sem_autorizacao\)/);
    expect(r.linhas?.join("\n")).not.toMatch(/AUTORIZADO\?!/);
    expect(r.linhas?.join("\n")).toMatch(/mensagem nova, contato nunca autorizado.*não responde/);
    expect(r.linhas?.join("\n")).toMatch(/mais velha que o TTL.*não responde \(autorizacao_expirada\)/);
  });

  it("checkDenyByDefault · authorization with reason outside the vocabulary → FAIL", async () => {
    await q(`update contacts set ai_authorized_reason = 'importado_planilha' where id = $1`, [CT_AUTHORIZED]);
    const r = await checkDenyByDefault(ctx());
    await q(`update contacts set ai_authorized_reason = 'respondi:form-1:sub-1' where id = $1`, [CT_AUTHORIZED]);
    expect(r.status).toBe("FAIL");
    expect(r.detalhe).toMatch(/fora do produto/);
  });

  it("checkCampaigns · generic → FAIL; specific → PASS; stuck to another channel → PASS", async () => {
    await q(
      `update organizations set settings = jsonb_set(settings,'{campanhas_whatsapp}', $2::jsonb) where id = $1`,
      [ORG, JSON.stringify([{ id: "generica", match: { tipo: "contains", valor: "bom dia" } }])],
    );
    expect((await checkCampaigns(ctx())).status).toBe("FAIL");

    await q(
      `update organizations set settings = jsonb_set(settings,'{campanhas_whatsapp}', $2::jsonb) where id = $1`,
      [ORG, JSON.stringify([{ id: "generica-outro", channel_session_id: OTHERCANAL, match: { tipo: "contains", valor: "bom dia" } }])],
    );
    expect((await checkCampaigns(ctx())).status).toBe("PASS");

    await q(
      `update organizations set settings = jsonb_set(settings,'{campanhas_whatsapp}', $2::jsonb) where id = $1`,
      [ORG, JSON.stringify([{ id: "boa", match: { tipo: "contains", valor: "quero saber sobre o plano imobiliario premium" } }])],
    );
    expect((await checkCampaigns(ctx())).status).toBe("PASS");

    await q(`update organizations set settings = settings - 'campanhas_whatsapp' where id = $1`, [ORG]);
  });

  it("checkRespondiAutoriza · WARN without source, PASS with active source", async () => {
    expect((await checkReplyAuthorization(ctx())).status).toBe("WARN");
    await q(
      `insert into webhook_sources (id, organization_id, name, path_token, default_pipeline_id, default_stage_id)
         values ($1,$2,'Respondi','tok-gate-ativ',$3,$4) on conflict do nothing`,
      [WSRC, ORG, PIPE, STAGE],
    );
    const r = await checkReplyAuthorization(ctx());
    await q(`delete from webhook_sources where id = $1`, [WSRC]);
    expect(r.status).toBe("PASS");
    expect(r.linhas?.join("\n")).toMatch(/service_role pode UPDATE contacts.ai_authorized_at/);
  });

  it("checkCoberturaDosCaminhos · PASS (checkout, all paths with the marker)", async () => {
    const r = await checkPathCoverage(ctx());
    expect(["PASS", "INFO"]).toContain(r.status);
    expect(r.status).not.toBe("FAIL");
  });

  it("checkWritingPlan · describes the only writing, DOES NOT touch contacts", () => {
    const r = checkWritePlan(ctx());
    const txt = r.linhas?.join("\n") ?? "";
    expect(txt).toMatch(/update channel_sessions/);
    expect(txt).toMatch(/ZERO autorização em massa/);
    expect(txt).not.toMatch(/update contacts/);
    expect(txt).not.toMatch(/update conversations/);
  });
});
