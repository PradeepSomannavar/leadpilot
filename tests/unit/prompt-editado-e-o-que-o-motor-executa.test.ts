import ts from "typescript";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const AGENT = "55555555-5555-4555-8555-555555555555";
const VERSION = "99999999-9999-4999-8999-999999999999";
const PROMPT_OLD = "Você é o Tobias, atendente da loja.";


let recorded: Record<string, unknown> | null;

function agentLocal(over: Record<string, unknown> = {}) {
  return {
    id: AGENT,
    organization_id: ORG,
    name: "Tobias",
    description: null,
    model: "anthropic/claude-sonnet-4-6",
    system_prompt: PROMPT_OLD,
    is_active: true,
    is_default: true,
    kind: "rag_bot",
    priority: 0,
    published_version_id: null,
    archived_at: null,
    config: {},
    guardrails: [],
    active_kb_version_id: null,
    created_at: "2026-08-01T10:00:00Z",
    updated_at: "2026-08-01T10:00:00Z",
    ...over,
  };
}

function admin(row: Record<string, unknown>) {
  const q = (op: "select" | "update", patch?: Record<string, unknown>) => {
    const enc = {
      select: () => enc,
      eq: () => enc,
      is: () => enc,
      maybeSingle: async () => ({ data: row, error: null }),
      single: async () => {
        if (op === "update") {
          recorded = patch ?? {};
          return { data: { ...row, ...patch }, error: null };
        }
        return { data: row, error: null };
      },
    };
    return enc;
  };
  return {
    from: () => ({
      select: () => q("select"),
      update: (patch: Record<string, unknown>) => q("update", patch),
    }),
  };
}

function autenticar() {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "11111111-1111-4111-8111-111111111111" },
    org: { orgId: ORG, name: "Org", role: "admin" as const },
  } as never);
}

async function patch(body: Record<string, unknown>, row: Record<string, unknown>) {
  autenticar();
  vi.mocked(createAdminClient).mockReturnValue(admin(row) as never);
  const { PATCH } = await import("@/app/api/v1/ai/agents/[id]/route");
  const req = new NextRequest(`http://localhost/api/v1/ai/agents/${AGENT}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
  const response = await PATCH(req, { params: Promise.resolve({ id: AGENT }) } as never);
  return { status: response.status, corpo: await response.json() };
}

beforeEach(() => {
  vi.clearAllMocks();
  recorded = null;
});

describe("PATCH /api/v1/ai/agents/:id — content of published version is not edited by registration", () => {
  it("⭐ refuses system_prompt when the agent has a published version", async () => {
    const r = await patch(
      { system_prompt: "Texto NOVO que o dono acredita ter publicado" },
      agentLocal({ published_version_id: VERSION }),
    );



    expect(r.status).toBe(409);
    expect(recorded, "gravou em ai_agents um prompt que o motor não lê").toBeNull();


    expect(String(r.corpo.error.message)).toMatch(/vers/i);
    expect(r.corpo.error.code).toBe("state_conflict");
  });

  it("also refuses the model — it is version content just the same", async () => {
    const r = await patch(
      { model: "anthropic/claude-haiku-4-5" },
      agentLocal({ published_version_id: VERSION }),
    );
    expect(r.status, JSON.stringify(r.corpo)).toBe(409);
    expect(recorded).toBeNull();
  });

  it("⭐ rag_bot WITHOUT published version continues editing through registration", async () => {
    const r = await patch({ system_prompt: "Texto novo do atendente, com pelo menos vinte caracteres." }, agentLocal({ published_version_id: null }));

    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(recorded).toMatchObject({ system_prompt: "Texto novo do atendente, com pelo menos vinte caracteres." });
  });

  it("What is NOT version content remains editable with published version", async () => {


    const r = await patch(
      { name: "Tobias II", is_active: false },
      agentLocal({ published_version_id: VERSION }),
    );

    expect(r.status).toBe(200);
    expect(recorded).toMatchObject({ name: "Tobias II", is_active: false });
    expect(recorded).not.toHaveProperty("system_prompt");
  });

  it("⭐ the published VOICE agent edits the prompt through registration — this is the column that the voice engine reads", async () => {
    const r = await patch(
      { system_prompt: "Texto novo da ligação, com pelo menos vinte caracteres." },
      agentLocal({ channel: "voice", published_version_id: VERSION }),
    );

    expect(r.status, JSON.stringify(r.corpo)).toBe(200);
    expect(recorded).toMatchObject({
      system_prompt: "Texto novo da ligação, com pelo menos vinte caracteres.",
    });
  });

  it("the published WhatsApp agent remains refused when the channel is declared", async () => {
    const r = await patch(
      { system_prompt: "Texto NOVO que o dono acredita ter publicado" },
      agentLocal({ channel: "whatsapp", published_version_id: VERSION }),
    );

    expect(r.status, JSON.stringify(r.corpo)).toBe(409);
    expect(recorded).toBeNull();
  });
});

function elementsOfPage(source: string) {
  const ast = ts.createSourceFile("page.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const elements: ts.JsxSelfClosingElement[] = [];
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node)) elements.push(node);
    if (ts.isCallExpression(node)) calls.push(node);
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return { ast, elements, calls };
}
function editorLegacyOnlyInBranchOfVoice(source: string): boolean {
  const { elements } = elementsOfPage(source);
  const legados = elements.filter(n => n.tagName.getText() === "AgentEditorClient");
  return legados.every(node => {
    let pai: ts.Node | undefined = node.parent;
    while (pai) {
      if (ts.isIfStatement(pai) && /agent\.channel\s*===\s*"voice"/.test(pai.expression.getText())) return true;
      pai = pai.parent;
    }
    return false;
  });
}
function recoveryGuard(source: string): ts.Expression {
  const { elements } = elementsOfPage(source);
  const recovery = elements.filter(n => n.tagName.getText() === "LegacyRecovery");
  expect(recovery).toHaveLength(1);
  let parent: ts.Node | undefined = recovery[0]!.parent;
  while (parent && !ts.isJsxExpression(parent)) parent = parent.parent;
  if (!parent || !ts.isJsxExpression(parent) || !parent.expression) throw new Error("recuperação sem condição");
  return parent.expression;
}

function showsRecovery(node: ts.Expression, agent: { kind: string | null; published_version_id: string | null }): unknown {
  if (ts.isParenthesizedExpression(node)) return showsRecovery(node.expression, agent);
  if (ts.isJsxSelfClosingElement(node)) return true;
  if (ts.isStringLiteral(node)) return node.text;
  if (ts.isPropertyAccessExpression(node) && node.expression.getText() === "agent") return agent[node.name.text as keyof typeof agent];
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) return !showsRecovery(node.operand, agent);
  if (ts.isBinaryExpression(node)) {
    const left = showsRecovery(node.left, agent);
    switch (node.operatorToken.kind) {
      case ts.SyntaxKind.QuestionQuestionToken: return left ?? showsRecovery(node.right, agent);
      case ts.SyntaxKind.AmpersandAmpersandToken: return left && showsRecovery(node.right, agent);
      case ts.SyntaxKind.ExclamationEqualsEqualsToken: return left !== showsRecovery(node.right, agent);
    }
  }
  throw new Error(`Condição não reconhecida pelo instrumento: ${node.getText()}`);
}

describe("TELA uses the version editor and limits recovery to unpublished legacy", () => {
  const source = readFileSync(join(process.cwd(), "app/app/ai/agents/[id]/page.tsx"), "utf8");

  it("version editor receives selection based on published pointer", () => {
    const { elements, calls } = elementsOfPage(source);
    const tabs = elements.filter(n => n.tagName.getText() === "AgentTabs");
    expect(tabs).toHaveLength(1);
    const attrs = tabs[0]!.attributes.properties.filter(ts.isJsxAttribute);
    for (const name of ["agent", "draft", "published", "base", "versions"])
      expect(attrs.find(a => a.name.getText() === name)?.initializer?.getText()).toBe(`{${name}}`);
    const selector = calls.filter(c => c.expression.getText() === "escolherVersoesDaTela");
    expect(selector).toHaveLength(1);
    expect(selector[0]!.arguments[0]!.getText()).toBe("versions");
    expect(selector[0]!.arguments[1]!.getText()).toContain("agent.published_version_id");
    expect(editorLegacyOnlyInBranchOfVoice(source)).toBe(true);
  });

  it("the voice engine reads the column that the legacy editor writes — which supports the exception", () => {
    const agents = readFileSync(join(process.cwd(), "lib/ai/agents.ts"), "utf8");
    const body = /export async function getActiveVoiceAgent[\s\S]*?\n}/.exec(agents)?.[0] ?? "";
    expect(body, "não achei getActiveVoiceAgent — o instrumento cegou").not.toBe("");
    expect(body).toMatch(/\.from\(\s*["']ai_agents["']\s*\)/);
    expect(body).toMatch(/select\([^)]*system_prompt/);
    expect(
      body,
      "o motor de voz passou a resolver por versão publicada: a exceção do editor " +
        "legado em page.tsx perdeu o motivo e tem de sair",
    ).not.toMatch(/published_version_id/);
  });

  it("published agent of any kind does not return to recovery; Unversioned legacy remains achievable", () => {
    const guard = recoveryGuard(source);
    for (const kind of ["rag_bot", "mcp_agent", null])
      expect(showsRecovery(guard, { kind, published_version_id: VERSION })).toBe(false);
    expect(showsRecovery(guard, { kind: "rag_bot", published_version_id: null })).toBe(true);
    expect(showsRecovery(guard, { kind: "mcp_agent", published_version_id: null })).toBe(false);
  });

  it("negative control: ignoring the pointer returns to offering recovery to a published agent", () => {
    const sabotado = source.replace(/&&\s*!agent\.published_version_id/, "");
    expect(sabotado).not.toBe(source);
    expect(showsRecovery(recoveryGuard(sabotado), { kind: "rag_bot", published_version_id: VERSION })).toBe(true);
  });
});


vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
