import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ROOT = join(__dirname, "..", "..");
const DIR_CRON = join(ROOT, "app", "api", "v1", "cron");

function routesOfCron(): string[] {
  return readdirSync(DIR_CRON, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

export function auditsIncondicionais(source: string, nameDoFile: string): number[] {
  const file = ts.createSourceFile(nameDoFile, source, ts.ScriptTarget.Latest, true);
  const infratoras: number[] = [];

  const souCallOfAudit = (inValue: ts.Node): boolean =>
    ts.isCallExpression(inValue) && ts.isIdentifier(inValue.expression) && inValue.expression.text === "audit";

  const visitar = (inValue: ts.Node): void => {
    if (souCallOfAudit(inValue)) {
      let pai: ts.Node | undefined = inValue.parent;
      let underCondition = false;
      while (pai && !ts.isSourceFile(pai)) {
        if (
          ts.isIfStatement(pai) ||
          ts.isCatchClause(pai) ||
          ts.isConditionalExpression(pai) ||
          (ts.isBinaryExpression(pai) &&
            (pai.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
              pai.operatorToken.kind === ts.SyntaxKind.BarBarToken))
        ) {
          underCondition = true;
          break;
        }
        pai = pai.parent;
      }
      if (!underCondition) {
        infratoras.push(file.getLineAndCharacterOfPosition(inValue.getStart(file)).line + 1);
      }
    }
    ts.forEachChild(inValue, visitar);
  };

  visitar(file);
  return infratoras;
}

describe("cron routes × conditional audit (the CLASS)", () => {
  const routes = routesOfCron();

  it("the instrument sees the routes and calls (positive control)", () => {
    expect(routes.length).toBeGreaterThan(10);
    const withAudit = routes.filter((r) =>
      readFileSync(join(DIR_CRON, r, "route.ts"), "utf8").includes("audit("),
    );
    expect(withAudit.length).toBeGreaterThanOrEqual(6);
  });

  it.each(routesOfCron())("%s does not call audit() outside of condition", (route) => {
    const path = join(DIR_CRON, route, "route.ts");
    const rows = auditsIncondicionais(readFileSync(path, "utf8"), path);
    expect(
      rows,
      `app/api/v1/cron/${route}/route.ts chama audit() incondicionalmente na(s) linha(s) ` +
        `${rows.join(", ")}. Um cron de minuto em minuto que audita sempre grava ~43.200 ` +
        `linhas/mês numa instalação parada, numa tabela append-only. A guarda certa é ` +
        `"auditar quando houve efeito" — nunca "parar de auditar".`,
    ).toEqual([]);
  });

  it("the instrument indicates the violation when it exists (negative control)", () => {
    const sabotado = `
      import { audit } from "@/lib/audit";
      export async function GET() {
        const r = { swept: 0 };
        void audit({ action: "x", metadata: r });
        return r;
      }`;
    expect(auditsIncondicionais(sabotado, "sabotado.ts")).toHaveLength(1);
  });

  it("audit in the try body (NORMAL path) remains an infraction", () => {


    const sabotado = `
      import { audit } from "@/lib/audit";
      export async function GET() {
        try {
          void audit({ action: "x" });
        } catch {
          /* nada */
        }
      }`;
    expect(auditsIncondicionais(sabotado, "sabotado-try.ts")).toHaveLength(1);
  });

  it("the instrument does not confuse comments with code (control control)", () => {
    const prose = `
      // A regra é: só chamar audit({...}) quando houve efeito, nunca fora de if (...).
      export const x = 1;`;
    expect(auditsIncondicionais(prose, "prosa.ts")).toEqual([]);
  });
});

const SECRET = "segredo-de-cron-do-teste";

vi.mock("@/lib/env", () => ({
  env: {
    INTERNAL_CRON_SECRET: SECRET,
    INTERNAL_SECRET: "",
    JOB_QUEUE_RETENTION_DAYS: "",
    AUDIT_LOG_RETENTION_DAYS: "",
  },
}));

const auditou = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => auditou(...args) }));

const runRouting = vi.fn();
vi.mock("@/lib/routing/worker", () => ({ runRoutingWorker: () => runRouting() }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const chain: Record<string, unknown> = {};
      for (const metodo of ["update", "eq", "or"]) {
        chain[metodo] = () => chain;
      }
      chain.select = async () => ({ data: [], error: null });
      return chain;
    },
  }),
}));

function requestAuthorized(): Parameters<
  typeof import("@/app/api/v1/cron/routing-worker/route").GET
>[0] {


  return { headers: new Headers({ authorization: `Bearer ${SECRET}` }) } as never;
}

describe("routing-worker — audits when drained, shuts up when not drained", () => {
  beforeEach(() => {
    auditou.mockClear();
    runRouting.mockReset();
  });

  it("empty tick (batch_size 0, no error) DOES NOT audit", async () => {
    runRouting.mockResolvedValue({ batch_size: 0, outcomes: {}, errors: [] });
    const { GET } = await import("@/app/api/v1/cron/routing-worker/route");
    const answer = await GET(requestAuthorized());
    expect(answer.status).toBe(200);
    expect(auditou).not.toHaveBeenCalled();
  });

  it("tick that drained an AUDITA event (the direction that cannot be lost)", async () => {
    runRouting.mockResolvedValue({ batch_size: 1, outcomes: { assigned: 1 }, errors: [] });
    const { GET } = await import("@/app/api/v1/cron/routing-worker/route");
    await GET(requestAuthorized());
    expect(auditou).toHaveBeenCalledTimes(1);
    expect(auditou.mock.calls[0]?.[0]).toMatchObject({ action: "routing.worker_run" });
  });

  it("AUDITA event_log reading failure even with batch_size 0", async () => {
    runRouting.mockResolvedValue({
      batch_size: 0,
      outcomes: {},
      errors: ["event_log_pull_failed: timeout"],
    });
    const { GET } = await import("@/app/api/v1/cron/routing-worker/route");
    await GET(requestAuthorized());
    expect(auditou).toHaveBeenCalledTimes(1);
  });
});

