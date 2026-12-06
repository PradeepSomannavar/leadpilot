import { readFileSync } from "node:fs";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";
import {
  PERMANENT_ACCESS_MESSAGE,
  permanentAccessError,
  type SupportContext,
} from "@/lib/impersonate/support";

const ORG = "f3300000-0000-4000-8000-000000000001";
const SUPPORT: SupportContext = {
  id: "f3300000-0000-4000-8000-000000000002",
  organization_id: ORG,
  actor_user_id: "f3300000-0000-4000-8000-000000000003",
  auth_session_id: "f3300000-0000-4000-8000-000000000004",
  previous_organization_id: null,
  expires_at: "2099-01-01T00:00:00Z",
  name: "Business",
  locale: null,
  access_mode: "full",
  status: "active",
};

const state = vi.hoisted(() => ({ support: null as unknown, emitidos: 0 }));

vi.mock("next/navigation", () => ({
  redirect: (destination: string) => {
    throw new Error(`REDIRECT:${destination}`);
  },
}));
vi.mock("@/lib/auth/cache-curto", () => ({ invalidateOrganization: () => undefined }));
vi.mock("@/lib/audit", () => ({ audit: async () => undefined, isServiceRoleConfigured: () => true }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { onboarding_state: {}, onboarded_at: null }, error: null }) }),
      }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
  }),
}));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: async () => ({
    id: SUPPORT.actor_user_id,
    email: "dono@exemplo.invalid",
    full_name: "Owner",
    organizations: [],
    support: state.support,
  }),
  resolveActiveOrg: async () => ({ orgId: ORG, name: "Business", role: "admin" }),
}));
vi.mock("@/lib/team/convites", () => ({
  issueInvitation: async () => {
    state.emitidos += 1;
    return { email_dispatched: true, accept_url: "https://exemplo.invalid/aceite" };
  },
}));
vi.mock("@/lib/auth/issue-invite", () => ({
  issueInvite: async () => {
    state.emitidos += 1;
    return { email_dispatched: true, accept_url: "https://exemplo.invalid/aceite" };
  },
}));

const INVITATION = { invitations: [{ email: "novo@exemplo.invalid", role: "admin" as const }] };

describe("a regra", () => {
  it("refuses all follow-up sessions, in any form and state, and only she", () => {
    expect(permanentAccessError(null)).toBeNull();
    expect(permanentAccessError(undefined)).toBeNull();
    expect(permanentAccessError(SUPPORT)).toBe(PERMANENT_ACCESS_MESSAGE);
    expect(permanentAccessError({ ...SUPPORT, access_mode: "support_readonly" })).toBe(PERMANENT_ACCESS_MESSAGE);
    expect(permanentAccessError({ ...SUPPORT, status: "expired" })).toBe(PERMANENT_ACCESS_MESSAGE);
  });
});

describe("invitation via onboarding action", () => {
  beforeEach(() => {
    state.emitidos = 0;
  });

  it("active tracking with full access: decline before issuing", async () => {
    state.support = SUPPORT;
    const { sendOnboardingInvites } = await import("@/app/actions/onboarding/sendOnboardingInvites");
    expect(await sendOnboardingInvites(INVITATION)).toEqual({ ok: false, error: "forbidden" });
    expect(state.emitidos).toBe(0);
  });

  it("refusal carries the rule's unique message", async () => {
    state.support = SUPPORT;
    const { requireOnboardingCtx } = await import("@/app/actions/onboarding/_shared");
    await expect(requireOnboardingCtx()).rejects.toThrow(PERMANENT_ACCESS_MESSAGE);
  });

  it("control: without follow-up, the invitation is issued", async () => {
    state.support = null;
    const { sendOnboardingInvites } = await import("@/app/actions/onboarding/sendOnboardingInvites");
    await expect(sendOnboardingInvites(INVITATION)).rejects.toThrow("REDIRECT:/onboarding");
    expect(state.emitidos).toBe(1);
  });
});





const WRITES_OF_CREDENTIAL: Record<string, readonly string[]> = {
  team_invites: ["insert", "upsert"],
  api_tokens: ["insert", "upsert"],
  user_organizations: ["insert", "upsert", "update"],
  platform_admins: ["insert", "upsert"],
  contato_mcp_credenciais: ["insert", "upsert"],
};

const EMISSORES = new Set(["issueInvitation", "resendInvitation", "issueInvite", "applyInvitation"]);

const RULE = "permanentAccessError";
const CONTEXTS_THAT_APPLY_RULE: Record<string, string> = {
  requireOnboardingCtx: "app/actions/onboarding/_shared.ts",
};
const GUARDS = new Set([RULE, ...Object.keys(CONTEXTS_THAT_APPLY_RULE)]);

function nameCalled(call: ts.CallExpression): string | null {
  const e = call.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return null;
}


function writeOfCredential(call: ts.CallExpression): string | null {
  if (!ts.isPropertyAccessExpression(call.expression)) return null;
  const write = call.expression.name.text;
  const origin = call.expression.expression;
  if (!ts.isCallExpression(origin) || nameCalled(origin) !== "from") return null;
  const table = origin.arguments[0];
  if (!table || !ts.isStringLiteralLike(table)) return null;
  return WRITES_OF_CREDENTIAL[table.text]?.includes(write) ? `${table.text}.${write}` : null;
}

function callsLocal(inValue: ts.Node): ts.CallExpression[] {
  const achadas: ts.CallExpression[] = [];
  const visitar = (n: ts.Node) => {
    if (ts.isCallExpression(n)) achadas.push(n);
    ts.forEachChild(n, visitar);
  };
  visitar(inValue);
  return achadas;
}


function withoutStores(path: string, source: string): string[] {
  const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const achados: string[] = [];
  for (const stmt of sf.statements) {
    const calls = callsLocal(stmt);
    if (calls.some((c) => GUARDS.has(nameCalled(c) ?? ""))) continue;
    for (const c of calls) {
      const name = nameCalled(c);
      const effect = writeOfCredential(c) ?? (name && EMISSORES.has(name) ? `${name}()` : null);
      if (effect) achados.push(`${path}:${sf.getLineAndCharacterOfPosition(c.getStart()).line + 1} ${effect}`);
    }
  }
  return achados;
}

const ACTIONS = arquivosDeCodigo(["app/actions"]).map((abs) => ({
  caminho: caminhoRelativo(abs),
  fonte: readFileSync(abs, "utf8"),
}));

describe("fence: action that creates permanent access passes through the rule", () => {
  it("positive control: the scan sees the actions that issue an invitation", () => {
    const withEffect = ACTIONS.filter(({ caminho: path, fonte: source }) => {
      const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
      return callsLocal(sf).some((c) => writeOfCredential(c) || EMISSORES.has(nameCalled(c) ?? ""));
    }).map((a) => a.caminho);
    expect(withEffect).toEqual(
      expect.arrayContaining([
        "app/actions/onboarding/sendOnboardingInvites.ts",
        "app/actions/team/acceptInvite.ts",
      ]),
    );
  });

  it("disapproves a false action without the rule, and accepts it with it", () => {
    const falseValue = `"use server";
export async function plantar() {
  const admin = createAdminClient();
  await admin
    .from("api_tokens")
    .insert({ organization_id: "x" });
  await admin.from("user_organizations").update({ role: "admin" }).eq("user_id", "y");
  await issueInvitation(admin, {});
}
export async function revogar() {
  await createAdminClient().from("api_tokens").update({ revoked_at: "agora" });
}`;
    expect(withoutStores("app/actions/falsa.ts", falseValue)).toEqual([
      "app/actions/falsa.ts:4 api_tokens.insert",
      "app/actions/falsa.ts:7 user_organizations.update",
      "app/actions/falsa.ts:8 issueInvitation()",
    ]);
    const saved = falseValue.replace(
      "const admin = createAdminClient();",
      "if (permanentAccessError((await loadAuthUser())?.support)) return;\n  const admin = createAdminClient();",
    );
    expect(withoutStores("app/actions/falsa.ts", saved)).toEqual([]);
  });

  it("the context accepted as a guard applies the rule in fact", () => {
    for (const [functionValue, path] of Object.entries(CONTEXTS_THAT_APPLY_RULE)) {
      const sf = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
      const decl = sf.statements.find(
        (s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === functionValue,
      );
      expect(decl, `${functionValue} não está mais em ${path}`).toBeDefined();
      expect(
        callsLocal(decl!).some((c) => nameCalled(c) === RULE),
        `${functionValue} deixou de chamar ${RULE}(): as actions que confiam nele ficaram sem guarda`,
      ).toBe(true);
    }
  });

  it("no action records credentials or issues invitation without the rule", () => {
    const achados = ACTIONS.flatMap(({ caminho: path, fonte: source }) => withoutStores(path, source));
    expect(
      achados,
      [
        "Server Action criando acesso permanente sem permanentAccessError():",
        ...achados.map((a) => `  - ${a}`),
        "Chame permanentAccessError(user.support) (lib/impersonate/support.ts) antes do efeito,",
        "na mesma função, e recuse quando ela devolver mensagem.",
      ].join("\n"),
    ).toEqual([]);
  });
});
