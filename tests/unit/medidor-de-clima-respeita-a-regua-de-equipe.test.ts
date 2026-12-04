import fs from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const envMock: Record<string, string> = {
  ANTHROPIC_API_KEY: "sk-ant-teste",
  AI_GATEWAY_API_KEY: "",
  OPENROUTER_API_KEY: "",
  OPENAI_API_KEY: "",
};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/ai/log-invocation", () => ({ logInvocation: vi.fn() }));
vi.mock("@/lib/ai/cost", () => ({ computeCost: vi.fn(async () => 1) }));
vi.mock("@/lib/ai/gateway-binding", () => ({ resolverModeloDoPonto: vi.fn() }));
vi.mock("ai", () => ({ generateObject: vi.fn() }));

import { generateObject } from "ai";

import { resolverModeloDoPonto } from "@/lib/ai/gateway-binding";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { createAdminClient } from "@/lib/supabase/admin";
import { processSentiment } from "@/workers/ai-sentiment-worker";

const ROOT = process.cwd();
const source = (...parts: string[]) => fs.readFileSync(path.join(ROOT, ...parts), "utf8");
const withoutComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const ORG = "11111111-1111-4111-8111-111111111111";
const SESSION = "44444444-4444-4444-8444-444444444444";
const AGENT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VERSION = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONTACT = "55555555-5555-4555-8555-555555555555";


const TEXT_DO_PARTNER = "por que você não respondeu meus áudios? E se fosse um cliente? Eu iria ficar sem resposta?";

const NOTE_IRRITADA = 0.1;

type Row = Record<string, unknown>;

function doAdmin(database: Record<string, Row[]>, rpcs: Row[]) {
  const from = (table: string) => {
    const filters: Array<(l: Row) => boolean> = [];
    const rows = () => (database[table] ?? []).filter((l) => filters.every((f) => f(l)));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = new Proxy(
      {},
      {
        get: (target, prop: string) => {
          if (prop === "maybeSingle" || prop === "single") {
            return () => Promise.resolve({ data: rows()[0] ?? null, error: null });
          }
          if (prop === "then") {
            return (ok: (v: unknown) => unknown, failure?: (e: unknown) => unknown) =>
              Promise.resolve({ data: rows(), error: null }).then(ok, failure);
          }
          return (...args: unknown[]) => {
            if (prop === "eq") filters.push((l) => l[args[0] as string] === args[1]);
            if (prop === "is") filters.push((l) => (l[args[0] as string] ?? null) === args[1]);
            return chain;
          };
        },
      },
    );
    return chain;
  };
  return {
    from,
    rpc: (name: string, args: Row) => {
      rpcs.push({ nome: name, ...args });
      return Promise.resolve({ data: null, error: null });
    },
  };
}

function scenario(tagsContact: string[], listOfOrg: string[]) {
  const msg = "22222222-2222-4222-8222-222222222222";
  const conv = "33333333-3333-4333-8333-333333333333";
  const settings = { crm: { internal_contact_tags: listOfOrg } };
  const database: Record<string, Row[]> = {
    organizations: [{ id: ORG, settings, locale: "pt-BR" }],
    messages: [
      {
        id: msg,
        organization_id: ORG,
        conversation_id: conv,
        body: TEXT_DO_PARTNER,
        direction: "inbound",
        metadata: {},
      },
    ],
    conversations: [
      {
        id: conv,
        organization_id: ORG,
        channel_session_id: SESSION,
        active_ai_agent_id: null,
        contact_id: CONTACT,
        is_group: false,
        assignee_kind: "ai",
        bot_silenced_until: null,
        organizations: { status: "active", settings },
        contacts: {
          force_human: false,
          ai_opt_out: false,
          ai_authorized_at: null,
          phone_number: "+5511988887777",
          tags: tagsContact,
        },
        channel_sessions: { metadata: {} },
      },
    ],
    ai_agents: [
      {
        id: AGENT,
        organization_id: ORG,
        config: {},
        kind: "mcp_agent",
        is_active: true,
        priority: 0,
        created_at: "2026-01-01T00:00:00.000Z",
        published_version_id: VERSION,
        archived_at: null,
        paused_at: null,
      },
    ],
    ai_agent_versions: [
      { id: VERSION, organization_id: ORG, agent_id: AGENT, channel_session_id: SESSION, status: "published" },
    ],
  };
  const event = {
    id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    organization_id: ORG,
    entity_id: msg,
    payload: { message_id: msg, conversation_id: conv },
  } as unknown as EventRow;
  return { banco: database, evento: event };
}

async function measure(tagsContact: string[], listOfOrg: string[]) {
  const { banco: database, evento: event } = scenario(tagsContact, listOfOrg);
  const rpcs: Row[] = [];
  vi.mocked(createAdminClient).mockReturnValue(
    doAdmin(database, rpcs) as unknown as ReturnType<typeof createAdminClient>,
  );
  const result = await processSentiment(event);
  return { resultado: result, alertas: rpcs.filter((r) => r["p_event_type"] === "ai.sentiment_alert") };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(resolverModeloDoPonto).mockResolvedValue({
    model: "modelo-dublê",
    modelId: "anthropic/claude-haiku-4-5",
  } as unknown as Awaited<ReturnType<typeof resolverModeloDoPonto>>);
  vi.mocked(generateObject).mockResolvedValue({
    object: { sentiment_score: NOTE_IRRITADA, reasoning_short: "irritado com o atendimento" },
    usage: { inputTokens: 10, outputTokens: 5 },
  } as unknown as Awaited<ReturnType<typeof generateObject>>);
});

describe("weather meter × team ruler (#3534)", () => {
  it("The team's phone doesn't go down as a customer — neither pays for the model, nor calls a person", async () => {
    const r = await measure(["equipe"], ["equipe"]);

    expect(r.resultado).toEqual({ skipped: true, reason: "nao_elegivel_para_ia:contato_interno" });
    expect(generateObject, "pagou o modelo para um alerta que o handoff recusaria").not.toHaveBeenCalled();
    expect(r.alertas, "o sócio foi passado a uma pessoa e o agente calado (low_sentiment)").toHaveLength(0);
  });

  it("CONTROL: telephone outside the team, in the same scenario, continues to be measured", async () => {
    const r = await measure([], ["equipe"]);

    expect(r.resultado).toMatchObject({ skipped: false, sentiment_score: NOTE_IRRITADA });
    expect(generateObject).toHaveBeenCalledTimes(1);
    expect(r.alertas, "o cliente irritado deixou de chamar uma pessoa").toHaveLength(1);
  });

  it("the rule is the same as for the shift: both transports read `contacts.tags` and deliver `contactTags`", () => {
    // Shift and drain (`pg` pool).
    const pg = withoutComments(source("lib", "ai", "elegibilidade", "consulta-pg.ts"));
    expect(pg, "o SQL do turno deixou de trazer a etiqueta interna").toMatch(
      /ct\.tags\s+as contact_tags/,
    );
    expect(pg).toMatch(/contactTags:\s*r\.contact_tags/);

    // Climate meter (supabase-js).
    const sb = withoutComments(source("lib", "ai", "elegibilidade", "consulta-supabase.ts"));
    expect(sb, "o embed do contato deixou de trazer a etiqueta interna").toMatch(
      /contacts:contact_id\([^)]*\btags\b/,
    );
    expect(sb).toMatch(/contactTags:\s*row\.contacts\?\.tags/);



    const gate = withoutComments(source("lib", "ai", "elegibilidade", "gate.ts"));
    expect(gate).toMatch(
      /contatoInterno:\s*isInternalContact\(raw\.contactTags,\s*tagsInternasDaOrg\(raw\.orgSettings\)\)/,
    );
    expect(gate).toMatch(/if \(e\.contatoInterno\)/);
    expect(gate).toMatch(/motivo:\s*"contato_interno"/);
  });
});
