import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";

import { describe, expect, it, vi } from "vitest";
import ts from "typescript";

import {
  comHandoffSeOrcamentoAcabar,
  HANDOFF_REASON_ORCAMENTO,
  RESUMO_DO_HANDOFF_POR_ORCAMENTO,
  TITULO_DO_HANDOFF_POR_ORCAMENTO,
} from "@/lib/agent-engine/agent/inbound-turn";
import type { DesfechoDoAviso } from "@/lib/agent-engine/agent/aviso-de-escalacao";
import { corpoDoBloqueio } from "@/lib/agent-engine/edge/llm/orcamento";
import { LlmBudgetExceededError } from "@/lib/agent-engine/edge/llm/run-model-call";
import { montarBriefingDaPassagem } from "@/lib/escalacao/briefing-da-passagem";

const ROOT = process.cwd();
const INBOUND = join(ROOT, "lib/agent-engine/agent/inbound-turn.ts");
const WORKER = join(ROOT, "workers/agent-worker/main.ts");
const LAYOUT = join(ROOT, "workers/agent-worker/dispor-job-apos-falha.ts");
const HEADER = join(ROOT, "components/inbox/ConversationHeader.tsx");

const ORG = "11111111-1111-4111-8111-111111111111";
const LEAD = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";
const SUMMARY_DO_CHECKPOINT = "Commitments: enviar orçamento";

function poolFalse(opts: { falhaEm?: string } = {}) {
  const callsLocal: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    callsLocal.push({ sql, params });
    if (opts.falhaEm !== undefined && sql.includes(opts.falhaEm)) {
      throw new Error("banco fora");
    }
    return { rows: [], rowCount: 0 };
  });
  return { pool: { query } as never, chamadas: callsLocal, query };
}

function logFalse() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never;
}

function noticeSpy() {
  return vi.fn(async (): Promise<DesfechoDoAviso> => ({ avisado: true }));
}

function context(pool: unknown, log: unknown, warnLead = noticeSpy()) {
  return {
    pool: pool as never,
    tenantId: ORG,
    leadId: LEAD,
    conversationId: CONVERSATION,
    briefingDoCheckpoint: async () =>
      montarBriefingDaPassagem({
        checkpoint: {
          commitments: ["enviar orçamento"],
          objections: [],
          next_action: "ligar amanhã",
          rolling_summary: "",
        },
      }),
    avisarLead: warnLead,
    log: log as never,
  };
}


function sqlsDoHandoff(callsLocal: Array<{ sql: string }>): string[] {
  return callsLocal.map((c) => c.sql.replace(/\s+/gu, " ").trim());
}

describe("the budget escort", () => {
  it("happy path: returns the value and does not write anything to the bank", async () => {
    const { pool, chamadas: callsLocal } = poolFalse();
    const log = logFalse();

    const returned = await comHandoffSeOrcamentoAcabar(context(pool, log), async () => "turno ok");

    expect(returned).toBe("turno ok");
    expect(callsLocal, "handoff disparado num turno que deu certo").toEqual([]);
  });

  it("an error that is NOT a budget error passes straight away — no handoff, no swallowing", async () => {
    const { pool, chamadas: callsLocal } = poolFalse();
    const other = new Error("provider down");

    await expect(
      comHandoffSeOrcamentoAcabar(context(pool, logFalse()), async () => {
        throw other;
      }),
    ).rejects.toBe(other);

    expect(
      callsLocal,
      "um 500 do provedor não pode empurrar a conversa para a fila humana: ele volta sozinho",
    ).toEqual([]);
  });

  it("budget exhausted: the lead gains a human, with the three keys to the job’s ROW", async () => {
    const { pool, chamadas: callsLocal } = poolFalse();
    const error = new LlmBudgetExceededError();

    await expect(
      comHandoffSeOrcamentoAcabar(context(pool, logFalse()), async () => {
        throw error;
      }),
    ).rejects.toBe(error);

    const sqls = sqlsDoHandoff(callsLocal);


    const forceHuman = callsLocal.find((c) => c.sql.includes("set force_human = true"));
    expect(forceHuman, `nenhum update de force_human. SQLs: ${sqls.join(" | ")}`).toBeDefined();
    expect(forceHuman?.params).toEqual([ORG, LEAD]);


    const conversation = callsLocal.find((c) => c.sql.includes("update conversations"));
    expect(conversation).toBeDefined();
    expect(conversation?.sql).toContain("'ai_handling' then 'pending'");
    expect(conversation?.params?.[0]).toBe(ORG);
    expect(conversation?.params?.[1]).toBe(CONVERSATION);
    expect(conversation?.params).toContain(HANDOFF_REASON_ORCAMENTO);


    const crons = callsLocal.find((c) => c.sql.includes("update cron_jobs"));
    expect(crons?.params).toEqual([ORG, LEAD]);


    const inbox = callsLocal.find((c) => c.sql.includes("agent_inbox_items"));
    expect(inbox, "handoff sem item na Central é passagem que ninguém vê").toBeDefined();
    expect(inbox?.params).toContain(TITULO_DO_HANDOFF_POR_ORCAMENTO);


    const handoff = callsLocal.find((c) => c.sql.includes("insert into passagens_de_atendimento"));
    expect(handoff, "a passagem por teto de gasto não virou registro").toBeDefined();
    expect(handoff?.params).toContain("teto_de_gasto");
    expect(handoff?.params).toContain("orcamento_de_ia");
  });

  it("handoff summary is fixed text + checkpoint — never a generated summary", async () => {
    const { pool, chamadas: callsLocal } = poolFalse();
    const call = vi.fn(async () => {
      throw new LlmBudgetExceededError();
    });

    await expect(comHandoffSeOrcamentoAcabar(context(pool, logFalse()), call)).rejects.toThrow();

    expect(call).toHaveBeenCalledTimes(1);

    const handoff = callsLocal.find((c) => c.sql.includes("insert into passagens_de_atendimento"));
    const body = String(handoff?.params?.find((p) => typeof p === "string" && p.includes(RESUMO_DO_HANDOFF_POR_ORCAMENTO)) ?? "");
    expect(body).toContain(RESUMO_DO_HANDOFF_POR_ORCAMENTO);
    expect(body, "o humano assume sem o contexto acumulado da conversa").toContain(
      SUMMARY_DO_CHECKPOINT,
    );
    expect(
      RESUMO_DO_HANDOFF_POR_ORCAMENTO,
      "o resumo precisa dizer que o lead NÃO pediu humano — senão quem assume responde a um pedido que não houve",
    ).toContain("the lead did NOT ask for human support");
  });

  it("the lead is WARNED, and before the lock is armed", async () => {
    const { pool, chamadas: callsLocal } = poolFalse();
    const warn = noticeSpy();
    let noticedInCall = -1;
    warn.mockImplementation(async () => {
      noticedInCall = callsLocal.length;
      return { avisado: true };
    });

    await expect(
      comHandoffSeOrcamentoAcabar(context(pool, logFalse(), warn), async () => {
        throw new LlmBudgetExceededError();
      }),
    ).rejects.toThrow();

    expect(warn, "escolta que silencia sem avisar é o defeito original").toHaveBeenCalledTimes(1);

    const iForceHuman = callsLocal.findIndex((c) => c.sql.includes("set force_human = true"));
    expect(iForceHuman, "sem force_human não há passagem para medir a ordem contra").toBeGreaterThanOrEqual(0);
    expect(
      noticedInCall,
      "o aviso saiu DEPOIS de force_human — a trava que ele acabou de armar veta o envio",
    ).toBeLessThanOrEqual(iForceHuman);
  });

  it("warning that it has not arrived turns into a LINE in the Central item", async () => {
    const { pool, chamadas: callsLocal } = poolFalse();
    const warn = vi.fn(
      async (): Promise<DesfechoDoAviso> => ({
        avisado: false,
        porque: "messaging_window_closed",
        motivoCodigo: "fora_da_janela",
      }),
    );

    await expect(
      comHandoffSeOrcamentoAcabar(context(pool, logFalse(), warn), async () => {
        throw new LlmBudgetExceededError();
      }),
    ).rejects.toThrow();

    const inbox = callsLocal.find((c) => c.sql.includes("agent_inbox_items"));
    const body = String(inbox?.params?.[2] ?? "");
    expect(body).toMatch(/The client was NOT notified/u);
    expect(body).toContain("We're outside the hours when this channel sends messages");
    expect(body, "código de gate na tela de quem opera").not.toContain("messaging_window_closed");

    const handoff = callsLocal.find((c) => c.sql.includes("insert into passagens_de_atendimento"));
    expect(handoff?.params).toContain("fora_da_janela");
    expect(handoff?.params).toContain(false);
  });

  it("warning that failure does NOT prevent passage", async () => {


    const { pool, chamadas: callsLocal } = poolFalse();
    const warn = vi.fn(async () => {
      throw new Error("canal fora");
    });

    await expect(
      comHandoffSeOrcamentoAcabar(context(pool, logFalse(), warn as never), async () => {
        throw new LlmBudgetExceededError();
      }),
    ).rejects.toThrow();

    expect(
      callsLocal.some((c) => c.sql.includes("set force_human = true")),
      "o aviso derrubou a passagem que ele deveria só anteceder",
    ).toBe(true);
  });

  it("handoff that fails lets his error, not the budget one, RAISE", async () => {
    const { pool } = poolFalse({ falhaEm: "set force_human = true" });

    await expect(
      comHandoffSeOrcamentoAcabar(context(pool, logFalse()), async () => {
        throw new LlmBudgetExceededError();
      }),
    ).rejects.toThrow("banco fora");
  });
});


function callsDoCore(text: string) {
  const ast = ts.createSourceFile("inbound.ts", text, ts.ScriptTarget.Latest, true);
  const callsLocal: Array<{ tipo: "operacional" | "preview" | "sem_escolta"; texto: string }> = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "executarTurnoDoAgente") {
      const ancestors: ts.Node[] = [];
      for (let p = node.parent; p; p = p.parent) ancestors.push(p);
      const owner = ancestors.find(ts.isFunctionDeclaration)?.name?.text;
      const escoltado = ancestors.some(p => ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === "comHandoffSeOrcamentoAcabar");
      const preview = owner === "runAgentPreview" && node.arguments.length === 6 &&
        node.arguments[1]?.kind === ts.SyntaxKind.NullKeyword && node.arguments[5]?.getText(ast) === "preview";
      callsLocal.push({ tipo: owner === "runAgentTurn" && escoltado ? "operacional" : preview ? "preview" : "sem_escolta", texto: node.getText(ast) });
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return callsLocal;
}

describe("the call site — AST separates the non-job preview from the escorted operational shift", () => {
  const sourceInbound = readFileSync(INBOUND, "utf8");
  const ESCOLTADO = "() => executarTurnoDoAgente(deps, job, pool, ctx, input),";

  it("there is a single escorted operational entry and an explicitly jobless preview", () => {
    const calls = callsDoCore(sourceInbound);
    expect(calls.map(c => c.tipo).sort()).toEqual(["operacional", "preview"]);
    const ast = ts.createSourceFile("inbound.ts", sourceInbound, ts.ScriptTarget.Latest, true);
    const declarations = ast.statements.filter(ts.isFunctionDeclaration).filter(n => n.name?.text === "executarTurnoDoAgente");
    expect(declarations).toHaveLength(1);
    expect(declarations[0]!.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword) ?? false).toBe(false);
  });

  function auxiliaresOutDoCore(text: string) {
    const ast = ts.createSourceFile("inbound.ts", text, ts.ScriptTarget.Latest, true);
    const found: Array<{ nome: string; owner: string | undefined }> = [];
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ["classifyStage", "maybeCompact"].includes(node.expression.text)) {
        let parent: ts.Node | undefined = node.parent;
        while (parent && !ts.isFunctionDeclaration(parent)) parent = parent.parent;
        found.push({ nome: node.expression.text, owner: parent && ts.isFunctionDeclaration(parent) ? parent.name?.text : undefined });
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
    return found;
  }
  it("all classification and compaction aids are inside the core", () => {
    const calls = auxiliaresOutDoCore(sourceInbound);
    expect(new Set(calls.map(c => c.nome))).toEqual(new Set(["classifyStage", "maybeCompact"]));
    expect(calls.filter(c => c.owner !== "executarTurnoDoAgente")).toEqual([]);
  });

  it("negative control: removing the escort is accused even maintaining the number of calls", () => {
    const sabotado = sourceInbound.replace(ESCOLTADO, "() => Promise.resolve(),\n  );\n  await executarTurnoDoAgente(deps, job, pool, ctx, input);\n  void (");
    expect(sabotado).not.toBe(sourceInbound);
    expect(callsDoCore(sabotado)).toHaveLength(2);
    expect(callsDoCore(sabotado).filter(c => c.tipo === "sem_escolta")).toHaveLength(1);
  });
  it("negative control: a new shortcut is accused without removing the legitimate escort", () => {
    const sabotado = `${sourceInbound}\nasync function atalho() { await executarTurnoDoAgente(a, b, c, d, e); }`;
    expect(callsDoCore(sabotado).map(c => c.tipo).sort()).toEqual(["operacional", "preview", "sem_escolta"]);
  });
  it("negative control: preview cannot carry an operational job", () => {
    const sabotado = sourceInbound.replace(/(await executarTurnoDoAgente\(\s*deps,\s*)null,/, "$1job,");
    expect(sabotado).not.toBe(sourceInbound);
    expect(callsDoCore(sabotado).filter(c => c.tipo === "sem_escolta")).toHaveLength(1);
  });
  it("negative control: an auxiliary outside the nucleus is accused", () => {
    const sabotado = `${sourceInbound}\nasync function atalho() { await classifyStage(x); }`;
    expect(auxiliaresOutDoCore(sabotado).filter(c => c.owner !== "executarTurnoDoAgente")).toEqual([{ nome: "classifyStage", owner: "atalho" }]);
  });

  it("the budget error declares itself terminal — that's what the queue reads", () => {
    const error = new LlmBudgetExceededError() as unknown as { terminal?: unknown };
    expect(
      error.terminal,
      "sem esta propriedade o worker manda o bloqueio para failJob e a Central afoga em job_dead",
    ).toBe(true);
  });
});

describe("the queue treats a business veto as a veto, not as an incident", () => {
  const sourceWorker = readFileSync(WORKER, "utf8").replace(/\s+/gu, " ");
  const sourceLayout = readFileSync(LAYOUT, "utf8").replace(/\s+/gu, " ");
  const DELEGATION = "await disporJobAposFalha(pool, job, workerId, err, terminal, log);";
  const ROUTING =
    'else if (terminal) { const reason = error instanceof Error ? error.message : String(error); ' +
    'await cancelJob(pool, job.id, workerId, (reason.split("\\n", 1)[0] ?? "").slice(0, 300), claimOfJob(job)?.acquired_at); } ' +
    "else { await failJob(pool, job.id, workerId, error, claimOfJob(job)?.acquired_at); }";

  it("terminal error goes to cancelJob; the rest remains in failJob", () => {
    expect(sourceWorker.length, "guarda de vacuidade: arquivo do worker vazio").toBeGreaterThan(1000);
    expect(sourceWorker).toContain('import { disporJobAposFalha } from "./dispor-job-apos-falha";');
    expect(sourceWorker).toContain(DELEGATION);
    expect(
      sourceLayout,
      "bloqueio por orçamento em failJob = 5 tentativas por conversa + 1 job_dead crítico sem dedup por job",
    ).toContain(ROUTING);
    expect(sourceWorker).toContain("ehVetoPermanenteDeNegocio(err)");
  });

  it("negative control: the detector reports the return of the failJob", () => {
    const sabotado = sourceLayout.replace("await cancelJob(", "await failJob(");
    expect(sabotado).not.toBe(sourceLayout);
    expect(sabotado).not.toContain(ROUTING);
  });

  it("negative control: the detector accuses the catch that stops delegating", () => {
    const sabotado = sourceWorker.replace(DELEGATION, "await failJob(pool, job.id, workerId, err);");
    expect(sabotado).not.toBe(sourceWorker);
    expect(sabotado).not.toContain(DELEGATION);
  });
});

describe("budget dead code doesn't come back", () => {
  const DELETED = [
    "workers/ai-budget-checker.cron.ts",
    "workers/ai-budget-reset.cron.ts",
    "lib/ai/dispatcher/budget.ts",
  ];
  const SYMBOLS = ["runBudgetChecker", "runBudgetReset", "checkTenantBudget"];
  const RAIZES = ["app", "components", "hooks", "lib", "workers"] as const;

  function files(dir: string): string[] {
    const alvos: string[] = [];
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const rel = posix.join(dir, entry.name);
      if (entry.isDirectory()) alvos.push(...files(rel));
      else if (rel.endsWith(".ts") || rel.endsWith(".tsx")) alvos.push(rel);
    }
    return alvos;
  }


  function withoutComments(source: string): string {
    return source
      .split("\n")
      .filter((l) => {
        const t = l.trim();
        return !t.startsWith("//") && !t.startsWith("*") && !t.startsWith("/*");
      })
      .join("\n");
  }

  const alvos = RAIZES.flatMap((r) => files(r));

  it("the three files do not exist", () => {
    expect(DELETED.filter((f) => existsSync(join(ROOT, f)))).toEqual([]);
  });

  it("no one references the deleted symbols", () => {
    expect(alvos.length, "guarda de vacuidade: a varredura não achou arquivo").toBeGreaterThan(500);
    const vivos = alvos.filter((f) => {
      const source = withoutComments(readFileSync(join(ROOT, f), "utf8"));
      return SYMBOLS.some((s) => source.includes(s));
    });
    expect(vivos, "referência a código apagado — o `verify` quebra no próximo build").toEqual([]);
  });

  it("dead flags no longer have a decision reader", () => {
    const leitores = alvos.filter((f) => {
      if (f === "lib/database.types.ts") return false;
      const source = withoutComments(readFileSync(join(ROOT, f), "utf8"));
      return source.includes("is_throttled") || source.includes("is_disabled");
    });
    expect(leitores).toEqual([]);
  });

  it("negative control: scanning sees a reader when it exists", () => {
    const withReader = withoutComments('const x = row.is_throttled;\n// is_disabled num comentário\n');
    expect(withReader.includes("is_throttled")).toBe(true);
    expect(withReader.includes("is_disabled")).toBe(false);
  });
});

describe("budget texts name buttons that exist", () => {
  const sourceHeader = readFileSync(HEADER, "utf8");

  function labelButtonOfReturns(): string {
    const block = sourceHeader.slice(sourceHeader.indexOf('data-testid="devolver-ao-automatico"'));
    const closing = block.indexOf("</Button>");
    const bodyButton = closing === -1 ? block : block.slice(0, closing);
    const incidents = [...bodyButton.matchAll(/t\("([^"]+)"\)/g)];
    const last = incidents[incidents.length - 1];
    if (last === undefined) {
      throw new Error(
        "não achei o rótulo do botão de volta em ConversationHeader.tsx — o extrator perdeu o alvo. " +
          "Perder o alvo NÃO é aprovação: conserte o extrator, nunca apague o caso.",
      );
    }
    return last[1]!;
  }

  it("the back button exists and has a readable label (vacuity guard)", () => {
    expect(sourceHeader).toContain('data-testid="devolver-ao-automatico"');
    expect(labelButtonOfReturns().length).toBeGreaterThan(3);
  });

  it("the body of the Central item sends the customer to the button that exists", () => {
    expect(
      corpoDoBloqueio(15_000, 10_000),
      "a IA parou e o texto manda procurar um botão que não está na tela",
    ).toContain(labelButtonOfReturns());
  });

  it("the summary delivered to the human who also assumes", () => {
    expect(RESUMO_DO_HANDOFF_POR_ORCAMENTO).toContain(labelButtonOfReturns());
  });

  it("negative control: the detector detects the renamed label", () => {


    const renamed = sourceHeader.replace(
      `t("${labelButtonOfReturns()}")`,
      't("Voltar para a IA")',
    );
    expect(renamed).not.toBe(sourceHeader);
    const blockRenamed = renamed.slice(renamed.indexOf('data-testid="devolver-ao-automatico"'));
    const closingRenamed = blockRenamed.indexOf("</Button>");
    const bodyRenamed =
      closingRenamed === -1 ? blockRenamed : blockRenamed.slice(0, closingRenamed);
    const incidentsRenomeadas = [...bodyRenamed.matchAll(/t\("([^"]+)"\)/g)];
    const newValue = incidentsRenomeadas[incidentsRenomeadas.length - 1]?.[1];
    expect(newValue).toBe("Voltar para a IA");
    expect(corpoDoBloqueio(15_000, 10_000)).not.toContain(newValue as string);
  });
});
