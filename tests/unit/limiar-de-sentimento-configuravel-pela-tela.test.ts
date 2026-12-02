import { readFileSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { AGENT_CONFIG_DEFAULTS, agentPatchSchema } from "@/lib/ai/guardrails-schema";
import { DEFAULT_SENTIMENT_THRESHOLD } from "@/lib/ai/prompts/sentiment";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/impersonate/support")>()),
  requireSupportWrite: vi.fn(async () => null),
}));

const ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "77777777-7777-4777-8777-777777777777";


let row: Record<string, unknown>;

let recorded: Record<string, unknown> | null;

function agent(config: Record<string, unknown>) {
  return {
    id: AGENT,
    organization_id: ORG,
    name: "Escritório Souza",
    description: "Atendimento de contas bloqueadas",
    model: "anthropic/claude-sonnet-4-6",
    system_prompt: "Você é o assistente do escritório. Responda com clareza.",
    is_active: true,
    is_default: true,
    kind: "mcp_agent",
    priority: 0,
    published_version_id: "99999999-9999-4999-8999-999999999999",
    archived_at: null,
    config,
    guardrails: [],
    active_kb_version_id: null,
    created_at: "2026-08-01T10:00:00Z",
    updated_at: "2026-08-01T10:00:00Z",
  };
}

function database() {
  const enc = (patch?: Record<string, unknown>) => ({
    select: () => enc(patch),
    update: (p: Record<string, unknown>) => enc(p),
    eq: () => enc(patch),
    is: () => enc(patch),
    maybeSingle: async () => ({ data: { ...row }, error: null }),
    single: async () => {
      if (patch) {
        Object.assign(row, patch);
        recorded = patch;
      }
      return { data: { ...row }, error: null };
    },
  });
  return { from: () => enc() };
}

async function call(method: "GET" | "PATCH", body?: unknown) {
  const req = new NextRequest(`http://localhost/api/v1/ai/agents/${AGENT}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers: { "content-type": "application/json" },
  });
  const route = await import("@/app/api/v1/ai/agents/[id]/route");
  return route[method](req, { params: Promise.resolve({ id: AGENT }) } as never);
}

async function patch(body: Record<string, unknown>, configInitial: Record<string, unknown>) {
  row = agent(configInitial);
  recorded = null;
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "11111111-1111-4111-8111-111111111111" },
    org: { orgId: ORG, name: "Org", role: "admin" as const },
  } as never);
  vi.mocked(createAdminClient).mockReturnValue(database() as never);
  vi.mocked(createClient).mockResolvedValue(database() as never);
  return call("PATCH", body);
}

beforeEach(() => {
  vi.clearAllMocks();
  recorded = null;
});

describe("PATCH /api/v1/ai/agents/:id — sentiment_threshold is accepted and persisted", () => {
  it("responds 200 and the value appears when rereading the route", async () => {
    const response = await patch(
      { config: { sentiment_threshold: 0.1 } },
      { aceita_comandos_celular: true, temperature: 0.9 },
    );
    expect(response.status).toBe(200);

    const releitura = await call("GET");
    expect(releitura.status).toBe(200);


    const body = (await releitura.json()) as { data: { config: Record<string, unknown> } };
    expect(
      body.data.config["sentiment_threshold"],
      "o PATCH respondeu 200 e o valor não está na releitura — a chave foi descartada como desconhecida",
    ).toBe(0.1);

    expect(body.data.config).toMatchObject({
      aceita_comandos_celular: true,
      temperature: 0.9,
    });
    expect(recorded?.["config"]).toMatchObject({ sentiment_threshold: 0.1 });
  });

  it("outside the range 0–1 the PATCH responds 422, not a 200 that ignores", async () => {


    const response = await patch({ config: { sentiment_threshold: 1.4 } }, {});
    expect(response.status).toBe(422);
    expect(recorded).toBeNull();
  });

  it("the PATCH scheme does not discard the key as unknown", () => {

    const config = agentPatchSchema.parse({ config: { sentiment_threshold: 0.1 } }).config;
    expect(config).toEqual({ sentiment_threshold: 0.1 });
  });

  it("the declared default is the same as the one the worker uses when the key is missing", () => {


    expect(AGENT_CONFIG_DEFAULTS.sentiment_threshold).toBe(DEFAULT_SENTIMENT_THRESHOLD);
  });

  it("the recorded value is exactly the key that the worker reads", () => {


    const worker = readFileSync(
      path.join(__dirname, "..", "..", "workers", "ai-sentiment-worker.ts"),
      "utf8",
    );
    expect(worker).toContain('agentConfig["sentiment_threshold"]');
  });
});

describe("the agent screen is the port a person uses", () => {
  const ROOT = path.join(__dirname, "..", "..");
  const COMPONENT = path.join(
    ROOT,
    "app",
    "app",
    "ai",
    "agents",
    "[id]",
    "_components",
    "LimiarDeSentimento.tsx",
  );

  it("the card exists, writes the key along the route and the agent screen renders it", () => {
    const source = readFileSync(COMPONENT, "utf8");
    expect(source).toContain("sentiment_threshold");
    expect(source).toContain("/api/v1/ai/agents/");

    const form = readFileSync(
      path.join(ROOT, "app", "app", "ai", "agents", "[id]", "_components", "AgentForm.tsx"),
      "utf8",
    );
    expect(form).toContain("LimiarDeSentimento");
  });

});
