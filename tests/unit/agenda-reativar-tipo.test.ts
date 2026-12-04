import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => true),
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));


vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/impersonate/support")>()),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));

const ROOT = join(__dirname, "..", "..");
const ROUTE_TYPES = join(ROOT, "app", "api", "v1", "agenda", "tipos", "route.ts");
const ROUTE_REACTIVATE = join(ROOT, "app", "api", "v1", "agenda", "tipos", "reativar", "route.ts");
const SCREEN = join(ROOT, "app", "app", "settings", "tenant", "agenda", "_client.tsx");

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const TYPE = "33333333-3333-4333-8333-333333333333";
const OTHER_ORG_TYPE = "44444444-4444-4444-8444-444444444444";


let tableTarget: string | null = null;
let update: Record<string, unknown> | null = null;
let filters: Record<string, unknown> = {};

let row: { id: string } | null = null;

function order(body?: unknown): NextRequest {
  return new NextRequest("https://crm.exemplo/api/v1/agenda/tipos/reativar", {
    method: "POST",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  tableTarget = null;
  update = null;
  filters = {};
  row = { id: TYPE };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: ANA } as never,
    org: { orgId: ORG } as never,
  });
  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => ({
      update: (values: Record<string, unknown>) => {
        tableTarget = table;
        update = values;
        const chain = {
          eq: (column: string, value: unknown) => {
            filters[column] = value;
            return chain;
          },
          select: () => chain,
          maybeSingle: async () => ({ data: row, error: null }),
        };
        return chain;
      },
    }),
  } as never);
});

describe("POST /api/v1/agenda/tipos/reactivate — behavior", () => {
  it("turn the type back on, in the right table", async () => {
    const { POST } = await import("@/app/api/v1/agenda/tipos/reativar/route");
    const r = await POST(order({ id: TYPE }));
    expect(r.status).toBe(200);
    expect(tableTarget).toBe("calendar_event_types");
    expect(
      update,
      "a rota respondeu 200 sem gravar nada — que é exatamente o que o botão " +
        "antigo fazia, só que com 422 em vez de 200",
    ).toEqual({ is_active: true });
  });

  it("the tenant comes from the SESSION — without this the service role reactivates type of other house", async () => {
    const { POST } = await import("@/app/api/v1/agenda/tipos/reativar/route");
    await POST(order({ id: OTHER_ORG_TYPE }));
    expect(filters.organization_id).toBe(ORG);
    expect(filters.id).toBe(OTHER_ORG_TYPE);
  });

  it("audit with its own verb, and not as a change in any field", async () => {
    const { POST } = await import("@/app/api/v1/agenda/tipos/reativar/route");
    await POST(order({ id: TYPE }));
    expect(audit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(audit).mock.calls[0]?.[0]).toMatchObject({
      action: "agenda.tipo_reativado",
      organizationId: ORG,
      resourceType: "calendar_event_types",
      resourceId: TYPE,
      actorUserId: ANA,
    });
  });

  it("does not say that he reactivated what does not exist", async () => {


    row = null;
    const { POST } = await import("@/app/api/v1/agenda/tipos/reativar/route");
    const r = await POST(order({ id: TYPE }));
    expect(r.status).toBe(404);
    expect(audit).not.toHaveBeenCalled();
  });

  it("body without `id` is rejected BEFORE any writing", async () => {
    const { POST } = await import("@/app/api/v1/agenda/tipos/reativar/route");
    const r = await POST(order({}));
    expect(r.status).toBe(422);
    expect(update, "a validação falhou e a rota gravou mesmo assim").toBeNull();
    expect(audit).not.toHaveBeenCalled();
  });

  it("reactivation requires `manager` — and paper refusal stops before writing", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(null, { status: 403 }) as never,
    } as never);
    const { POST } = await import("@/app/api/v1/agenda/tipos/reativar/route");
    const r = await POST(order({ id: TYPE }));
    expect(r.status).toBe(403);
    expect(update).toBeNull();
  });

  it("CONTROL: the stuntman only records when the route writes", () => {
    expect(update).toBeNull();
    expect(filters).toEqual({});
  });
});

function ast(path: string): ts.SourceFile {
  const source = readFileSync(path, "utf8");
  return ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function traverses(inValue: ts.Node, visit: (n: ts.Node) => void): void {
  visit(inValue);
  inValue.forEachChild((child) => traverses(child, visit));
}


function keysOfConstante(file: ts.SourceFile, name: string): string[] {
  let achadas: string[] | null = null;
  traverses(file, (inValue) => {
    if (
      ts.isVariableDeclaration(inValue) &&
      ts.isIdentifier(inValue.name) &&
      inValue.name.text === name &&
      inValue.initializer &&
      ts.isObjectLiteralExpression(inValue.initializer)
    ) {
      achadas = inValue.initializer.properties.flatMap((p) =>
        p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? [p.name.text] : [],
      );
    }
  });
  if (achadas === null) throw new Error(`não achei \`const ${name} = { … }\` — a rota mudou de forma`);
  return achadas;
}

function desembrulha(inValue: ts.Expression): ts.Expression {
  let current = inValue;
  for (;;) {
    if (ts.isAsExpression(current) || ts.isSatisfiesExpression(current) || ts.isTypeAssertionExpression(current)) {
      current = current.expression;
      continue;
    }
    if (ts.isParenthesizedExpression(current)) {
      current = current.expression;
      continue;
    }
    return current;
  }
}

function keysSent(file: ts.SourceFile, metodo: string, path: string): string[] {
  const keys = new Set<string>();
  let foundCall = false;

  const collects = (obj: ts.ObjectLiteralExpression): void => {
    for (const prop of obj.properties) {
      if (ts.isSpreadAssignment(prop)) {
        traverses(prop.expression, (n) => {
          if (ts.isObjectLiteralExpression(n)) collects(n);
        });
        continue;
      }
      if (prop.name && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name))) {
        keys.add(prop.name.text);
      }
    }
  };

  traverses(file, (inValue) => {
    if (!ts.isCallExpression(inValue)) return;
    const target = inValue.expression;
    if (!ts.isPropertyAccessExpression(target)) return;
    if (!ts.isIdentifier(target.expression) || target.expression.text !== "apiClient") return;
    if (target.name.text !== metodo) return;
    const first = inValue.arguments[0];
    if (!first || !ts.isStringLiteral(first) || first.text !== path) return;
    foundCall = true;
    const body = inValue.arguments[1];
    if (!body) return;
    const nu = desembrulha(body);
    if (ts.isObjectLiteralExpression(nu)) collects(nu);
  });

  if (!foundCall) {
    throw new Error(`não achei \`apiClient.${metodo}("${path}", …)\` na tela — a chamada mudou de forma`);
  }
  return [...keys];
}

function keysOfExtend(file: ts.SourceFile, name: string): string[] {
  let achadas: string[] | null = null;
  traverses(file, (inValue) => {
    if (
      ts.isVariableDeclaration(inValue) &&
      ts.isIdentifier(inValue.name) &&
      inValue.name.text === name &&
      inValue.initializer
    ) {
      traverses(inValue.initializer, (inside) => {
        if (
          ts.isCallExpression(inside) &&
          ts.isPropertyAccessExpression(inside.expression) &&
          inside.expression.name.text === "extend" &&
          inside.arguments.length === 1 &&
          ts.isObjectLiteralExpression(inside.arguments[0]!)
        ) {
          achadas = (inside.arguments[0] as ts.ObjectLiteralExpression).properties.flatMap((pr) =>
            pr.name && (ts.isIdentifier(pr.name) || ts.isStringLiteral(pr.name)) ? [pr.name.text] : [],
          );
        }
      });
    }
  });
  if (achadas === null) throw new Error(`não achei \`const ${name} = … .extend({ … })\` — a rota mudou de forma`);
  return achadas;
}

describe("crossing screen → route: the screen does not send a field that the route discards", () => {
  const route = ast(ROUTE_TYPES);
  const screen = ast(SCREEN);
  const fieldsOfType = keysOfConstante(route, "camposDoTipo");
  const onlyInPatch = keysOfExtend(route, "alterarSchema");
  const onlyInCreation = keysOfExtend(route, "criarComRascunhoSchema");

  it("CONTROL: both ends were actually read", () => {
    expect(fieldsOfType.length, "camposDoTipo veio vazio — o leitor de AST cegou").toBeGreaterThan(5);
    expect(fieldsOfType).toContain("duration_minutes");
    expect(
      fieldsOfType,
      "`is_active` entrou em camposDoTipo — então o PATCH voltou a poder DESLIGAR " +
        "um tipo, e a trilha perdeu a distinção entre alterar e desativar",
    ).not.toContain("is_active");
  });

  it("CONTROL: alterSchema's `.extend` was read, and did not bring `is_active`", () => {
    expect(onlyInPatch, "`.extend` do alterarSchema veio vazio — o leitor de AST cegou").toContain("id");
    expect(onlyInPatch).not.toContain("is_active");
  });

  it("PATCH: every key sent is accepted by `alterarSchema`", () => {


    const accepted = new Set([...fieldsOfType, ...onlyInPatch]);
    const sent = keysSent(screen, "patch", "/api/v1/agenda/tipos");
    expect(sent.length).toBeGreaterThan(1);
    expect(
      sent.filter((c) => !accepted.has(c)),
      "Zod descarta chave desconhecida em SILÊNCIO: o campo some do corpo, o " +
        "`update` chega vazio e quem clicou recebe 422 sem saber por quê. Foi " +
        "assim que o botão Reativar passou a vida inteira sem funcionar.",
    ).toEqual([]);
  });

  it("POST: every key sent upon creation is accepted by `criarSchema`", () => {
    const accepted = new Set([...fieldsOfType, ...onlyInCreation]);
    const sent = keysSent(screen, "post", "/api/v1/agenda/tipos");
    expect(sent.length).toBeGreaterThan(1);
    expect(sent.filter((c) => !accepted.has(c))).toEqual([]);
  });

  it("draft is only accepted in actually used creation, without releasing is_active in PATCH", () => {
    expect(onlyInCreation).toContain("service_draft");
    expect(onlyInCreation).not.toContain("is_active");
    expect([...fieldsOfType, ...onlyInPatch]).not.toContain("service_draft");
    expect(readFileSync(ROUTE_TYPES, "utf8")).toContain("criarComRascunhoSchema.safeParse");
  });

  it("the Reactivate button points to a route that EXISTS", () => {
    const sent = keysSent(screen, "post", "/api/v1/agenda/tipos/reativar");
    expect(sent).toEqual(["id"]);
    expect(existsSync(ROUTE_REACTIVATE), `sem arquivo em ${ROUTE_REACTIVATE}`).toBe(true);
    expect(readFileSync(ROUTE_REACTIVATE, "utf8")).toMatch(/export async function POST/);
  });

  it("no screen call clears the compiler with `as never`", () => {
    const infratoras: string[] = [];
    traverses(screen, (inValue) => {
      if (!ts.isCallExpression(inValue)) return;
      const target = inValue.expression;
      if (!ts.isPropertyAccessExpression(target)) return;
      if (!ts.isIdentifier(target.expression) || target.expression.text !== "apiClient") return;
      for (const arg of inValue.arguments) {
        traverses(arg, (n) => {
          if (ts.isAsExpression(n) && n.type.kind === ts.SyntaxKind.NeverKeyword) {
            infratoras.push(`apiClient.${target.name.text} — ${n.expression.getText().slice(0, 60)}`);
          }
        });
      }
    });
    expect(infratoras).toEqual([]);
  });
});
