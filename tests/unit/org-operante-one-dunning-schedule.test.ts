import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const RAIZES = ["app", "lib", "workers"];
const RULE = "lib/organization/operante.ts";
const TRANSITION_OF_STATE = ["app/admin/", "app/api/v1/admin/"];
const STATUS_OF_ORG = new Set(["active", "suspended", "redacted", "archived"]);
const RECEPTOR_OF_ORG = /(^|[^a-z])org|Org|organi[sz]a[tcç]/;
const CALLS_OF_DECISION = new Set(["redirect", "fail", "notFound"]);
const FILTERS = new Set(["eq", "neq", "in", "not", "filter", "match"]);
const COMPARISONS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);


const ALLOWLIST: Record<string, string> = {
  "app/actions/shell/setActiveOrg.ts": "troca de org só para ativa; molde anterior ao predicado",
};

function isLiteralOfStatus(e: ts.Node): boolean {
  return (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) && STATUS_OF_ORG.has(e.text);
}

function isStatusOfOrg(e: ts.Expression): boolean {
  if (ts.isIdentifier(e)) return e.text === "orgStatus" || e.text === "org_status";
  if (!ts.isPropertyAccessExpression(e)) return false;
  const name = e.name.text;
  if (name === "orgStatus" || name === "org_status") return true;
  return name === "status" && RECEPTOR_OF_ORG.test(e.expression.getText());
}

function isComparisonOfStatusOfOrg(inValue: ts.Node): inValue is ts.BinaryExpression {
  if (!ts.isBinaryExpression(inValue) || !COMPARISONS.has(inValue.operatorToken.kind)) return false;
  return (
    (isStatusOfOrg(inValue.left) && isLiteralOfStatus(inValue.right)) ||
    (isStatusOfOrg(inValue.right) && isLiteralOfStatus(inValue.left))
  );
}

function isInDecision(inValue: ts.Node): boolean {
  let child: ts.Node = inValue;
  let pai = inValue.parent;
  while (pai && !ts.isSourceFile(pai) && !ts.isFunctionLike(pai)) {
    if (ts.isJsxExpression(pai)) return false;
    if (ts.isReturnStatement(pai)) return true;
    if (ts.isIfStatement(pai) && pai.expression === child) return true;
    if (
      ts.isCallExpression(pai) &&
      ts.isIdentifier(pai.expression) &&
      CALLS_OF_DECISION.has(pai.expression.text) &&
      pai.arguments.some((a) => a === child)
    )
      return true;
    child = pai;
    pai = pai.parent;
  }

  return !!pai && ts.isArrowFunction(pai) && pai.body === child;
}

function chainComesOfOrganizations(e: ts.Expression): boolean {
  let current: ts.Expression = e;
  for (;;) {
    if (ts.isCallExpression(current)) {
      const [first] = current.arguments;
      if (
        ts.isPropertyAccessExpression(current.expression) &&
        current.expression.name.text === "from" &&
        first !== undefined &&
        ts.isStringLiteral(first) &&
        first.text === "organizations"
      )
        return true;
      current = current.expression;
    } else if (ts.isPropertyAccessExpression(current) || ts.isParenthesizedExpression(current) || ts.isAwaitExpression(current)) {
      current = current.expression;
    } else {
      return false;
    }
  }
}

function isFilterOfStatusOfOrg(inValue: ts.Node): boolean {
  if (!ts.isCallExpression(inValue) || !ts.isPropertyAccessExpression(inValue.expression)) return false;
  if (!FILTERS.has(inValue.expression.name.text)) return false;
  const [column, ...rest] = inValue.arguments;
  if (column === undefined || !ts.isStringLiteral(column)) return false;
  const columnEmbutida = column.text === "organizations.status";
  if (!columnEmbutida && column.text !== "status") return false;
  const hasLiteral = rest.some(
    (a) => isLiteralOfStatus(a) || (ts.isArrayLiteralExpression(a) && a.elements.some(isLiteralOfStatus)),
  );
  return hasLiteral && (columnEmbutida || chainComesOfOrganizations(inValue.expression.expression));
}

function decisionsByStatusOfOrg(source: string, name: string): number[] {
  const file = ts.createSourceFile(
    name,
    source,
    ts.ScriptTarget.Latest,
    true,
    name.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const rows: number[] = [];
  const visitar = (inValue: ts.Node): void => {
    if ((isComparisonOfStatusOfOrg(inValue) && isInDecision(inValue)) || isFilterOfStatusOfOrg(inValue)) {
      rows.push(file.getLineAndCharacterOfPosition(inValue.getStart(file)).line + 1);
    }
    ts.forEachChild(inValue, visitar);
  };
  visitar(file);
  return rows;
}

function filesOf(dir: string): string[] {
  const output: string[] = [];
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name !== "node_modules") output.push(...filesOf(rel));
    } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !e.name.endsWith(".d.ts")) {
      output.push(rel);
    }
  }
  return output;
}

function scan(): Map<string, number[]> {
  const achados = new Map<string, number[]>();
  for (const root of RAIZES) {
    for (const rel of filesOf(root)) {
      if (rel === RULE || TRANSITION_OF_STATE.some((p) => rel.startsWith(p))) continue;
      const rows = decisionsByStatusOfOrg(readFileSync(join(ROOT, rel), "utf8"), rel);
      if (rows.length) achados.set(rel, rows);
    }
  }
  return achados;
}

describe("the probe (controls in the file itself)", () => {
  it.each([
    [`if (orgRow?.status === "suspended") redirect("/account-suspended");`, "a.ts"],
    [`async function f(){ const { data } = await admin.from("organizations").select("id").eq("status", "suspended"); }`, "b.ts"],
    [`function g(org: { status: string }) { return org.status === "active"; }`, "c.ts"],
    [`db.from("user_organizations").select("x").eq("organizations.status", "active");`, "d.ts"],
    [`if (m.org_status !== "active") return fail("org_suspended", "x", 403);`, "e.ts"],
    [`if (currentOrg.status !== "active") redirect("/x");`, "l.ts"],
    [`if (activeOrg?.status === "suspended") redirect("/x");`, "m.ts"],
    [`const ok = rows.filter((m) => m.org_status === "active");`, "n.ts"],
    [`if (orgRow.status === "active") redirect("/x");`, "o.ts"],
    [`if (Organizacao.status === "active") redirect("/x");`, "p.ts"],
  ])("accuses decision literally: %s", (source, name) => {
    expect(decisionsByStatusOfOrg(source, name)).toHaveLength(1);
  });

  it.each([
    [`if (!isOperating(orgRow?.status)) redirect("/account-suspended");`, "f.ts"],
    [`if (user.support.status !== "active") redirect("/support-ended");`, "g.ts"],
    [`const sql = "select 1 from organizations where status = 'active'";`, "h.ts"],
    [`export const X = () => <p>{organization.status === "suspended" && "Suspensa"}</p>;`, "i.tsx"],
    [`admin.from("followup_flow_pointers").select("id").eq("status", "active");`, "j.ts"],
    [`// if (org.status === "active") redirect("/x")\nexport const y = 1;`, "k.ts"],
  ])("does not accuse what is not a literal decision of org: %s", (source, name) => {
    expect(decisionsByStatusOfOrg(source, name)).toEqual([]);
  });
});

describe("the repository", () => {
  const achados = scan();

  it("no decision compares org status with literal outside the ruler", () => {
    const out = [...achados.entries()]
      .filter(([file]) => !(file in ALLOWLIST))
      .map(([file, rows]) => `${file}:${rows.join(",")}`);
    expect(
      out,
      "Use ehOperante / idsDeOrgsParadas / assertOrgOperante (lib/organization/operante.ts) " +
        "ou fn_org_operante no SQL, em vez de comparar organizations.status com literal.",
    ).toEqual([]);
  });

  it("the allowlist only shrinks: each entry still contains the decision, and says why", () => {
    for (const [file, reason] of Object.entries(ALLOWLIST)) {
      expect(achados.has(file), `${file} já não decide por literal — tire da allowlist`).toBe(true);
      expect(reason.trim().length).toBeGreaterThanOrEqual(20);
    }
  });
});
