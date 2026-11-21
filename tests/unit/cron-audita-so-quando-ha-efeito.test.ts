import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";

const RAIZ = join(__dirname, "..", "..");
const DIR_CRON = join(RAIZ, "app", "api", "v1", "cron");

function rotasDeCron(): string[] {
  return readdirSync(DIR_CRON, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

export function auditsIncondicionais(fonte: string, nomeDoArquivo: string): number[] {
  const arquivo = ts.createSourceFile(nomeDoArquivo, fonte, ts.ScriptTarget.Latest, true);
  const infratoras: number[] = [];

  const souChamadaDeAudit = (no: ts.Node): boolean =>
    ts.isCallExpression(no) && ts.isIdentifier(no.expression) && no.expression.text === "audit";

  const visitar = (no: ts.Node): void => {
    if (souChamadaDeAudit(no)) {
      let pai: ts.Node | undefined = no.parent;
      let sobCondicao = false;
      while (pai && !ts.isSourceFile(pai)) {
        if (
          ts.isIfStatement(pai) ||
          ts.isCatchClause(pai) ||
          ts.isConditionalExpression(pai) ||
          (ts.isBinaryExpression(pai) &&
            (pai.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
              pai.operatorToken.kind === ts.SyntaxKind.BarBarToken))
        ) {
          sobCondicao = true;
          break;
        }
        pai = pai.parent;
      }
      if (!sobCondicao) {
        infratoras.push(arquivo.getLineAndCharacterOfPosition(no.getStart(arquivo)).line + 1);
      }
    }
    ts.forEachChild(no, visitar);
  };

  visitar(arquivo);
  return infratoras;
}

describe("rotas de cron × auditoria condicional (a CLASSE)", () => {
  const rotas = rotasDeCron();

  it("o instrumento enxerga as rotas e as chamadas (controle positivo)", () => {
    expect(rotas.length).toBeGreaterThan(10);
    const comAudit = rotas.filter((r) =>
      readFileSync(join(DIR_CRON, r, "route.ts"), "utf8").includes("audit("),
    );
    expect(comAudit.length).toBeGreaterThanOrEqual(6);
  });

  it.each(rotasDeCron())("%s não chama audit() fora de condição", (rota) => {
    const caminho = join(DIR_CRON, rota, "route.ts");
    const linhas = auditsIncondicionais(readFileSync(caminho, "utf8"), caminho);
    expect(
      linhas,
      `app/api/v1/cron/${rota}/route.ts chama audit() incondicionalmente na(s) linha(s) ` +
        `${linhas.join(", ")}. Um cron de minuto em minuto que audita sempre grava ~43.200 ` +
        `linhas/mês numa instalação parada, numa tabela append-only. A guarda certa é ` +
        `"auditar quando houve efeito" — nunca "parar de auditar".`,
    ).toEqual([]);
  });

  it("o instrumento acusa a violação quando ela existe (controle negativo)", () => {
    const sabotado = `
      import { audit } from "@/lib/audit";
      export async function GET() {
        const r = { swept: 0 };
        void audit({ action: "x", metadata: r });
        return r;
      }`;
    expect(auditsIncondicionais(sabotado, "sabotado.ts")).toHaveLength(1);
  });

  it("audit no corpo do try (caminho NORMAL) continua sendo infração", () => {
    // A fresta que a permissão a `catch` poderia abrir: envolver a chamada de
    // sempre num `try` e chamá-la de condicional. O `try` roda sempre.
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

  it("o instrumento não confunde comentário com código (controle do controle)", () => {
    const prosa = `
      // A regra é: só chamar audit({...}) quando houve efeito, nunca fora de if (...).
      export const x = 1;`;
    expect(auditsIncondicionais(prosa, "prosa.ts")).toEqual([]);
  });
});

const SEGREDO = "segredo-de-cron-do-teste";

vi.mock("@/lib/env", () => ({
  env: {
    INTERNAL_CRON_SECRET: SEGREDO,
    INTERNAL_SECRET: "",
    JOB_QUEUE_RETENTION_DAYS: "",
    AUDIT_LOG_RETENTION_DAYS: "",
  },
}));

const auditou = vi.fn();
vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => auditou(...args) }));

const rodarRouting = vi.fn();
vi.mock("@/lib/routing/worker", () => ({ runRoutingWorker: () => rodarRouting() }));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const cadeia: Record<string, unknown> = {};
      for (const metodo of ["update", "eq", "or"]) {
        cadeia[metodo] = () => cadeia;
      }
      cadeia.select = async () => ({ data: [], error: null });
      return cadeia;
    },
  }),
}));

function requisicaoAutorizada(): Parameters<
  typeof import("@/app/api/v1/cron/routing-worker/route").GET
>[0] {
  // As rotas só leem `headers.get("authorization")`; montar um `NextRequest` de
  // verdade traria o runtime do Next para dentro de um teste que não o exercita.
  return { headers: new Headers({ authorization: `Bearer ${SEGREDO}` }) } as never;
}

describe("routing-worker — audita quando drenou, cala quando não drenou", () => {
  beforeEach(() => {
    auditou.mockClear();
    rodarRouting.mockReset();
  });

  it("tick vazio (batch_size 0, sem erro) NÃO audita", async () => {
    rodarRouting.mockResolvedValue({ batch_size: 0, outcomes: {}, errors: [] });
    const { GET } = await import("@/app/api/v1/cron/routing-worker/route");
    const resposta = await GET(requisicaoAutorizada());
    expect(resposta.status).toBe(200);
    expect(auditou).not.toHaveBeenCalled();
  });

  it("tick que drenou um evento AUDITA (a direção que não pode se perder)", async () => {
    rodarRouting.mockResolvedValue({ batch_size: 1, outcomes: { assigned: 1 }, errors: [] });
    const { GET } = await import("@/app/api/v1/cron/routing-worker/route");
    await GET(requisicaoAutorizada());
    expect(auditou).toHaveBeenCalledTimes(1);
    expect(auditou.mock.calls[0]?.[0]).toMatchObject({ action: "routing.worker_run" });
  });

  it("falha de leitura do event_log AUDITA mesmo com batch_size 0", async () => {
    rodarRouting.mockResolvedValue({
      batch_size: 0,
      outcomes: {},
      errors: ["event_log_pull_failed: timeout"],
    });
    const { GET } = await import("@/app/api/v1/cron/routing-worker/route");
    await GET(requisicaoAutorizada());
    expect(auditou).toHaveBeenCalledTimes(1);
  });
});

