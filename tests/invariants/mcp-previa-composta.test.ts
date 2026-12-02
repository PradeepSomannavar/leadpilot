import { randomUUID } from "node:crypto";
import pg from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.hoisted(() => { process.env.AI_CRED_AES_KEY = "iBc1Z2gYaAH4rEHs1dHQ2dvNQ6t4OfrdE1/Y6OSvtZY="; });

import { createAdminClient } from "@/lib/supabase/admin";
import { pgComoSupabase } from "../pg-como-supabase";
import { GOV_AGENT_A, seedGov } from "./gov-helpers";
import { replyFixture } from "../support/autonomia-fixture";
import { abrirMcpDaPrevia } from "../support/mcp-previa-http";
import * as carga from "@/lib/mcp/servidor-externo/carregar";
import * as ponte from "@/lib/ai/runtime/tools";
import * as politica from "@/lib/agent-engine/agent/preview";
import { ehLeituraRemota } from "@/lib/mcp/servidor-externo/leitura-remota";
import { cifrarChaveMcpExterno } from "@/lib/mcp/servidor-externo/segredo";
import { cifrar } from "@/lib/mcp/servidor-externo/cifra";
import * as cargaDoAgente from "@/lib/mcp/servidor-externo/do-agente/carregar";
import { toolIdRemoto } from "@/lib/mcp/servidor-externo/ids";
import { loadAgentVersionConfig } from "@/lib/agent-engine/agent/agent-config";
import { runAgentPreview, type InboundTurnDeps } from "@/lib/agent-engine/agent/inbound-turn";
import { generateReplyDraft } from "@/lib/agent-engine/agent/reply-drafts";
import { createFakeRegistry } from "@/lib/agent-engine/edge/llm/providers";
import { loadEnv } from "@/lib/agent-engine/env";
import { turnKnobsFromEnv } from "@/lib/agent-engine/agent/turn-knobs";
import { createLogger } from "@/lib/agent-engine/obs/logger";

const url = `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`;
const limits = { connectionString: url, max: 2, connectionTimeoutMillis: 5_000,
  query_timeout: 10_000, statement_timeout: 10_000, lock_timeout: 3_000 };
const pool = new pg.Pool(limits);


const poolOfAdapter = new pg.Pool({ ...limits, max: 1, types: {
  getTypeParser: (oid, formato) => oid === 17 ? (value: string) => value : pg.types.getTypeParser(oid, formato),
} });
const base = pgComoSupabase(poolOfAdapter);
const admin = { ...base, from(table: string) {
  const builder = base.from(table);
  if (table !== "api_tokens") return builder;
  const insert = builder.insert.bind(builder);


  builder.insert = ((value: Record<string, unknown>) => insert({ ...value,
    ...(Array.isArray(value.scopes) ? { scopes: JSON.stringify(value.scopes) } : {}),
  })) as typeof builder.insert;
  return builder;
} } as SupabaseClient;

const NAME = "consulta_sintetica";
const orgs: string[] = [];
let provider: Awaited<ReturnType<typeof abrirMcpDaPrevia>> | undefined;
let copying = false;
let contactMounted: string | undefined;
let nameOfCase = NAME;
let picked: ReturnType<typeof ponte.pickToolsFromMcp> = {};
let received: Parameters<typeof politica.applyPreviewPolicy>[0] = {};
let lastPreview: politica.TurnPreview | undefined;
const pickReal = ponte.pickToolsFromMcp;
const policyReal = politica.applyPreviewPolicy;
const loadReal = carga.carregarServidorMcpExternoDoTurno;
const loadOfAgentReal = cargaDoAgente.carregarServidoresDoAgenteNoTurno;

beforeAll(async () => {
  seedGov();
  vi.mocked(createAdminClient).mockReturnValue(admin as ReturnType<typeof createAdminClient>);
  await pool.query(`with v as(insert into playbook_versions(organization_id,layer,content)
    select null,'platform','## Identidade: Assistente sintético.'
    where not exists(select 1 from playbook_pointers where organization_id is null and layer='platform') returning id)
    insert into playbook_pointers(organization_id,layer,version_id) select null,'platform',id from v`);


  vi.spyOn(carga, "carregarServidorMcpExternoDoTurno").mockImplementation(async (db, org, ids, options) => {
    const built = await loadReal(db, org, ids, { ...options, fetch: provider!.fetch });
    return built ? { ...built, fetch: provider!.fetch,
      ...(contactMounted ? { contato: contactMounted } : {}) } : null;
  });
  vi.spyOn(cargaDoAgente, "carregarServidoresDoAgenteNoTurno").mockImplementation(
    async (db, org, agentId, ids, options) =>
      loadOfAgentReal(db, org, agentId, ids, { ...options, fetch: provider!.fetch }),
  );
  vi.spyOn(ponte, "pickToolsFromMcp").mockImplementation((entry) => {
    picked = pickReal(entry); return picked;
  });
  vi.spyOn(politica, "applyPreviewPolicy").mockImplementation((tools, p, ...rest) => {
    received = tools; lastPreview = p;

    const entry = { ...tools };
    if (copying && tools[nameOfCase]) entry[nameOfCase] = Object.assign({}, tools[nameOfCase]);
    return policyReal(entry, p, ...rest);
  });
});
beforeEach(() => {
  copying = false; contactMounted = undefined; picked = {}; received = {};
  lastPreview = undefined; nameOfCase = NAME;
});
afterAll(async () => {
  try {
    if (provider) await provider.fechar();
    if (orgs.length) await pool.query("delete from organizations where id=any($1::uuid[])", [orgs]);
  } finally { vi.restoreAllMocks(); await Promise.all([pool.end(), poolOfAdapter.end()]); }
});

function dependencias(): InboundTurnDeps {
  const knobs = turnKnobsFromEnv(loadEnv({ NODE_ENV: "test", SUPABASE_DB_URL: url,
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1", SUPABASE_SERVICE_ROLE_KEY: "fixture-pg-sem-postgrest" }));
  delete knobs.stageClassifier; delete knobs.jailbreak; delete knobs.promiseSemantic;
  return { crmCfg: { supabase: admin }, llmCfg: { anthropicApiKey: "provider-sintetico" }, knobs,
    log: createLogger(), clock: () => new Date("2026-09-07T15:00:00Z"),
    embed: async () => ({ embedding: Array(1536).fill(0.1), promptTokens: 0, model: "text-embedding-3-small" }),
    registry: createFakeRegistry(async (options) => {
      const results = options.prompt.filter((m) => m.role === "tool").flatMap((m) => m.content);
      const result = results.find((r) => "toolName" in r && r.toolName === nameOfCase);
      const sent = results.some((r) => "toolName" in r && r.toolName === "send_message");
      const has = options.tools?.some((t) => t.type === "function" && t.name === nameOfCase);
      const content = !options.tools?.length
        ? [{ type: "text" as const, text: JSON.stringify({ rolling_summary: "Fechamento sintético", commitments: [], objections: [], next_action: null }) }]
        : has && !result
          ? [{ type: "tool-call" as const, toolCallId: randomUUID(), toolName: nameOfCase, input: JSON.stringify({ consulta: "controle sintético" }) }]
          : result && JSON.stringify(result).includes("O catálogo sintético está disponível.") && !sent
            ? [{ type: "tool-call" as const, toolCallId: randomUUID(), toolName: "send_message",
                input: JSON.stringify({ body: "O catálogo sintético está disponível." }) }]
            : [{ type: "text" as const, text: "Concluído sem consulta adicional." }];
      return { content: content,
        finishReason: { unified: content[0]?.type === "tool-call" ? "tool-calls" : "stop", raw: undefined },
        usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 } }, warnings: [] };
    }) };
}
async function stateOfCustomer(org: string) {
  return (await pool.query(`select jsonb_build_object(
    'outbounds',(select count(*) from messages where organization_id=$1 and direction='outbound'),
    'notas',(select count(*) from lead_notes where organization_id=$1),
    'ledger',(select count(*) from send_ledger where organization_id=$1),
    'jobs',(select count(*) from job_queue where organization_id=$1),
    'contato',(select jsonb_agg(to_jsonb(c)) from contacts c where organization_id=$1),
    'conversa',(select jsonb_agg(to_jsonb(c)) from conversations c where organization_id=$1)) estado`, [org])).rows[0].estado;
}
async function execute(kind: politica.TurnPreview["kind"], options: {
  hint?: boolean; adminLeitura?: boolean; semEscolha?: boolean; semAtendimento?: boolean;
  nome?: string; outraIdentidade?: boolean; recusar?: boolean;
} = {}) {
  if (provider) await provider.fechar();
  nameOfCase = options.nome ?? NAME;
  provider = await abrirMcpDaPrevia([{ name: nameOfCase, leitura: "hint" in options ? options.hint : true }]);
  if (options.recusar) provider.recusar();
  const f = await replyFixture(pool); orgs.push(f.org);
  const encrypted = cifrarChaveMcpExterno(provider.chave);
  await pool.query(`update organizations set settings=jsonb_set(coalesce(settings,'{}'::jsonb),'{mcp_externo}',jsonb_build_object('endpoint',$2::text)),
    mcp_externo_chave_encrypted=$3::bytea,mcp_externo_chave_iv=$4::bytea,mcp_externo_chave_tag=$5::bytea
    where id=$1`, [f.org, provider.endpoint, encrypted.mcp_externo_chave_encrypted,
    encrypted.mcp_externo_chave_iv, encrypted.mcp_externo_chave_tag]);

  const raw = (await pool.query("select mcp_externo_chave_encrypted b from organizations where id=$1", [f.org])).rows[0].b as Buffer;
  const wire = (await poolOfAdapter.query("select mcp_externo_chave_encrypted b from organizations where id=$1", [f.org])).rows[0].b as string;
  expect(Buffer.isBuffer(raw)).toBe(true);
  expect(Buffer.from(wire.slice(2), "hex").equals(raw)).toBe(true);
  const agent = (await loadAgentVersionConfig(pool, f.org, f.agent, f.version))!;
  agent.toolIds = options.semEscolha ? [] : [toolIdRemoto(nameOfCase, options.adminLeitura === false ? "escrita" : "leitura")];
  agent.mcpExternoNoAtendimento = !options.semAtendimento;
  agent.versionCreatedBy = GOV_AGENT_A;
  if (options.outraIdentidade) contactMounted = randomUUID();
  if (kind === "assisted") {
    await pool.query(`insert into messages(organization_id,contact_id,conversation_id,channel_session_id,direction,type,status,body,sent_at)
      values($1,$2,$3,$4,'inbound','text','received','Consulte o catálogo sintético.','2026-09-07T14:00:00Z')`, [f.org,f.contact,f.conversation,f.channel]);
  }
  const before = await stateOfCustomer(f.org);
  if (kind === "sandbox") {
    await runAgentPreview(dependencias(), pool, { kind, organizationId: f.org, runId: randomUUID(), agent,
      context: politica.scenarioContext([{ direction: "inbound", body: "Consulte o catálogo sintético.", sent_at: "2026-09-07T14:00:00Z" }]),
      contactId: null, channelId: f.channel, result: politica.newPreviewResult() });
  } else {
    await generateReplyDraft(pool, dependencias(), { organizationId: f.org, contactId: f.contact,
      conversationId: f.conversation, channelId: f.channel, boundary: f.boundary, agent });
  }
  expect(lastPreview, "o motor real precisa ter alcançado a policy").toBeDefined();
  expect(await stateOfCustomer(f.org)).toEqual(before);
  return { f, preview: lastPreview!, chamadas: provider.chamadas };
}

describe("MCP in preview — inprocess compositing with real PG", () => {
  it.each(["sandbox", "assisted"] as const)("%s maintains object identity up to policy and receives actual output from the socket", async (kind) => {
    const { f, preview, chamadas: callsLocal } = await execute(kind);
    expect(received[NAME]).toBe(picked[NAME]);
    expect(ehLeituraRemota(received[NAME])).toBe(true);
    expect(preview.result.impediments.some((i) => i.code === "unknown_preview_tool")).toBe(false);
    expect(preview.result.candidates.some((c) => c.body.includes("O catálogo sintético está disponível."))).toBe(true);
    const calls = callsLocal.filter((c) => c.metodo === "tools/call");
    expect(calls).toHaveLength(1);
    expect(callsLocal.every((c) => c.autenticada)).toBe(true);
    expect(calls[0]?.contato).toBe(kind === "assisted" ? f.contact : undefined);
    const tokens = await pool.query("select scopes,revoked_at from api_tokens where organization_id=$1", [f.org]);
    expect(tokens.rows.length).toBeGreaterThan(0);
    expect(tokens.rows.every((r) => Array.isArray(r.scopes) && r.scopes.includes("mcp:read") && !r.scopes.includes("mcp:write"))).toBe(true);
    expect(tokens.rows.every((r) => r.revoked_at !== null)).toBe(true);
    await expect.poll(async () => Number((await pool.query(`select count(*) n from api_audit_log
      where organization_id=$1 and action='mcp.tool_called' and metadata->>'tool_name'=$2
      and metadata->>'success'='true'`, [f.org, NAME])).rows[0].n), { timeout: 2_000, interval: 20 }).toBe(1);
  });
  it.each([{ hint: undefined, adminLeitura: true }, { hint: false, adminLeitura: true }, { hint: true, adminLeitura: false }])(
    "hint=$hint/admin=$adminReading is closed until the supplier", async (options) => {
      const { preview, chamadas: callsLocal } = await execute("sandbox", options);
      expect(preview.result.impediments).toContainEqual({ code: "unknown_preview_tool", message: NAME });
      expect(callsLocal.filter((c) => c.metodo === "tools/call")).toEqual([]);
    },
  );
  it("deliberate clone before policy does not gain authority by name", async () => {
    copying = true;
    const { preview, chamadas: callsLocal } = await execute("sandbox");
    expect(ehLeituraRemota(picked[NAME])).toBe(true);
    expect(preview.result.impediments).toContainEqual({ code: "unknown_preview_tool", message: NAME });
    expect(callsLocal.filter((c) => c.metodo === "tools/call")).toEqual([]);
  });
  it("inbound's native name wins over marked remote object", async () => {
    const { chamadas: callsLocal } = await execute("sandbox", { nome: "get_lead_context" });
    expect(ehLeituraRemota(picked.get_lead_context)).toBe(true);
    expect(received.get_lead_context).not.toBe(picked.get_lead_context);
    expect(ehLeituraRemota(received.get_lead_context)).toBe(false);
    expect(callsLocal.filter((c) => c.metodo === "tools/call")).toEqual([]);
  });
  it.each([{ semEscolha: true }, { semAtendimento: true }])("without choice/option does not open discovery in service: %j", async (options) => {
    const { chamadas: callsLocal } = await execute("assisted", options);
    expect(callsLocal).toEqual([]);
  });
  it("Divergent mounted identity does not offer service consultation", async () => {
    const { chamadas: callsLocal } = await execute("assisted", { outraIdentidade: true });
    expect(picked[NAME]).toBeUndefined();
    expect(callsLocal.filter((c) => c.metodo === "tools/call")).toEqual([]);
  });
  it("real charger refuses contact from the other organization before opening the socket", async () => {
    const { f } = await execute("sandbox");
    const other = await replyFixture(pool); orgs.push(other.org);
    provider!.chamadas.splice(0);
    const result = await loadReal(admin, f.org, [toolIdRemoto(NAME, "leitura")], {
      contatoDoTurno: other.contact, noAtendimento: true, fetch: provider!.fetch,
    });
    expect(result).toBeNull();
    expect(provider!.chamadas).toEqual([]);
  });
  it("MCP refusal does not become successful query candidate", async () => {
    const { preview, chamadas: callsLocal } = await execute("sandbox", { recusar: true });
    expect(callsLocal.filter((c) => c.metodo === "tools/call")).toHaveLength(1);
    expect(preview.result.candidates).toEqual([]);
  });
});

const SLUG_OF_AGENT = "erpsint";
const NAMEDOMODELO = `${SLUG_OF_AGENT}__${NAME}`;

async function runOfAgent(options: {
  kind?: politica.TurnPreview["kind"];
  hint?: boolean | "ausente";
  adminLeitura?: boolean;
} = {}) {
  const kind = options.kind ?? "sandbox";
  if (provider) await provider.fechar();

  nameOfCase = NAMEDOMODELO;
  provider = await abrirMcpDaPrevia([
    { name: NAME, ...(options.hint === "ausente" ? {} : { leitura: options.hint ?? true }) },
  ]);
  const f = await replyFixture(pool); orgs.push(f.org);

  await pool.query(
    `insert into platform_config(chave,valor) values($1,'ligado')
     on conflict (chave) do update set valor='ligado'`,
    ["MODULO_MCP_POR_AGENTE"],
  );
  const encrypted = cifrar("chave", provider.chave);
  const server = (await pool.query(
    `insert into ai_agent_mcp_servers(organization_id,agent_id,nome,slug,endpoint,modo_autenticacao,
       chave_encrypted,chave_iv,chave_tag,chave_last4)
     values($1,$2,'ERP sintético',$3,$4,'chave_estatica',$5::bytea,$6::bytea,$7::bytea,$8)
     returning id`,
    [f.org, f.agent, SLUG_OF_AGENT, provider.endpoint, encrypted.chave_encrypted,
      encrypted.chave_iv, encrypted.chave_tag, provider.chave.slice(-4)],
  )).rows[0].id as string;
  const agent = (await loadAgentVersionConfig(pool, f.org, f.agent, f.version))!;
  agent.toolIds = [toolIdRemoto(NAME, options.adminLeitura === false ? "escrita" : "leitura", server)];
  agent.mcpExternoNoAtendimento = true;
  agent.versionCreatedBy = GOV_AGENT_A;
  if (kind === "assisted") {
    await pool.query(`insert into messages(organization_id,contact_id,conversation_id,channel_session_id,direction,type,status,body,sent_at)
      values($1,$2,$3,$4,'inbound','text','received','Consulte o catálogo sintético.','2026-09-07T14:00:00Z')`, [f.org,f.contact,f.conversation,f.channel]);
  }
  const before = await stateOfCustomer(f.org);
  if (kind === "sandbox") {
    await runAgentPreview(dependencias(), pool, { kind, organizationId: f.org, runId: randomUUID(), agent,
      context: politica.scenarioContext([{ direction: "inbound", body: "Consulte o catálogo sintético.", sent_at: "2026-09-07T14:00:00Z" }]),
      contactId: null, channelId: f.channel, result: politica.newPreviewResult() });
  } else {
    await generateReplyDraft(pool, dependencias(), { organizationId: f.org, contactId: f.contact,
      conversationId: f.conversation, channelId: f.channel, boundary: f.boundary, agent });
  }
  expect(lastPreview, "o motor real precisa ter alcançado a policy").toBeDefined();
  expect(await stateOfCustomer(f.org)).toEqual(before);
  return { f, preview: lastPreview!, chamadas: provider.chamadas };
}

describe("Agent's own MCP in preview — encrypted fixture and real transport", () => {
  it.each(["sandbox", "assisted"] as const)(
    "%s: Read marked AND declared readOnlyHint executes on the agent server socket",
    async (kind) => {
      const { preview, chamadas: callsLocal } = await runOfAgent({ kind });
      const chosen = received[NAMEDOMODELO];
      expect(chosen, "a ferramenta do servidor do agente precisa chegar à policy").toBeDefined();
      expect(ehLeituraRemota(chosen)).toBe(true);
      expect(preview.result.impediments.some((i) => i.code === "unknown_preview_tool")).toBe(false);
      expect(preview.result.candidates.some((c) => c.body.includes("O catálogo sintético está disponível."))).toBe(true);
      const calls = callsLocal.filter((c) => c.metodo === "tools/call");
      expect(calls).toHaveLength(1);
      expect(calls[0]?.ferramenta).toBe(NAME);


      expect(callsLocal.every((c) => c.autenticada)).toBe(true);
    },
  );
  it.each([
    { caso: "o servidor NÃO declara readOnlyHint", hint: "ausente" as const, adminLeitura: true },
    { caso: "o admin marca a ferramenta como Escrita", hint: true, adminLeitura: false },
  ])("$case: still refused and the socket is not called", async ({ hint, adminLeitura: adminReading }) => {
    const { preview, chamadas: callsLocal } = await runOfAgent({ hint, adminLeitura: adminReading });
    expect(ehLeituraRemota(received[NAMEDOMODELO])).toBe(false);
    expect(preview.result.impediments).toContainEqual({ code: "unknown_preview_tool", message: NAMEDOMODELO });
    expect(callsLocal.filter((c) => c.metodo === "tools/call")).toEqual([]);
  });
});
