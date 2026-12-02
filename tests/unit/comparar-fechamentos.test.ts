import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

import {
  avaliarConversa,
  entidades,
  instante,
  jaccard,
  medirPar,
  naoInferioridade,
  notaDaIntencao,
  notaDaPromessa,
  parear,
  resumir,
  TETO_DE_SAIDA_DA_AVALIACAO,
  tokens,
  type ConversaDoCorpus,
  type MensagemDoFechamento,
} from "@/lib/agent-engine/agent/abertura/comparar-fechamentos";
import { CHECKPOINT_INSTRUCTION, type CheckpointContent } from "@/lib/agent-engine/agent/abertura/checkpoint";
import { TETO_DE_SAIDA_PADRAO } from "@/lib/agent-engine/edge/llm/run-model-call";

function closing(p: Partial<CheckpointContent> = {}): CheckpointContent {
  return {
    commitments: [],
    objections: [],
    next_action: "aguardar o cliente",
    rolling_summary: "",
    declaracao: { intencoes: [], promessas: [], nada_a_declarar: true },
    ...p,
  };
}

const promise = (that: string, deadline: string | null = null) => ({ o_que: that, prazo: deadline });
const intention = (that: string) => ({ o_que: that, evidencia: "trecho" });

describe("tokens e Jaccard", () => {
  it("remove accent and case, cut short words and the stoplist", () => {
    expect([...tokens("Você VAI receber o Boleto amanhã")].sort()).toEqual(["amanha", "boleto", "receber"]);
  });

  it("empty on one side gives 0", () => {
    expect(jaccard("", "boleto")).toBe(0);
    expect(jaccard("quer remarcar", "quer remarcar")).toBe(1);
  });
});

describe("moment of the deadline", () => {
  it("equal dates in different zones are the same minute; non-parseable text becomes normalized text; null becomes null", () => {
    expect(instante("2026-11-12T10:00:00-03:00")).toBe(instante("2026-11-12T13:00:00Z"));
    expect(instante("Amanhã  de manhã")).toBe("amanha de manha");
    expect(instante(null)).toBeNull();
  });

  it("free text that V8's Date.parse accepts does not become the same minute", () => {
    expect(instante("sexta 10")).not.toBe(instante("segunda 10"));
    expect(instante("dia 12")).not.toBe(instante("até dia 12"));
    expect(instante("2026-11-12")).toBe(instante(" 2026-11-12 "));
    expect(typeof instante("2026-11-12")).toBe("number");
  });
});

describe("promise pairing", () => {
  it("1-to-1: two different promises at the same moment against just one in the arm → 1 in common", () => {
    const deadline = "2026-11-12T10:00:00-03:00";
    const current = closing({
      declaracao: {
        intencoes: [],
        promessas: [promise("enviar o boleto do pedido", deadline), promise("enviar o contrato do pedido", deadline)],
        nada_a_declarar: false,
      },
    });
    const braco = closing({
      declaracao: { intencoes: [], promessas: [promise("enviar o boleto do pedido", deadline)], nada_a_declarar: false },
    });
    const m = medirPar(current, braco, null);
    expect(m.promessas_atual).toBe(2);
    expect(m.promessas_braco).toBe(1);
    expect(m.promessas_em_comum).toBe(1);
    expect(m.prazos_atual).toBe(2);
    expect(m.prazos_em_comum).toBe(1);
  });

  it("a promise from the arm never matches two from the current one, and the pair with the highest note wins", () => {
    const a = [promise("enviar o boleto hoje"), promise("enviar o boleto do pedido hoje")];
    const b = [promise("enviar o boleto do pedido hoje")];
    expect(parear(a, b, notaDaPromessa)).toEqual([[1, 0]]);
  });

  it("the same schedule does not make two different promises marry — not even with the same deadline", () => {
    const deadline = "2026-11-12T10:00:00-03:00";
    expect(notaDaPromessa(promise("te mando o boleto amanhã 10h"), promise("vou confirmar a disponibilidade amanhã 10h"))).toBeNull();
    expect(
      notaDaPromessa(promise("te mando o boleto amanhã 10h", deadline), promise("vou confirmar a disponibilidade amanhã 10h", deadline)),
    ).toBeNull();
  });

  it("the equal term reinforces a paraphrase of the same THAT (positive control of reinforcement)", () => {
    const deadline = "2026-11-12T10:00:00-03:00";

    const x = promise("enviar boleto atualizado", deadline);
    const y = promise("mandar boleto atualizado hoje", deadline);
    expect(jaccard(x.o_que, y.o_que)).toBeCloseTo(0.4, 5);
    expect(notaDaPromessa(x, y)).not.toBeNull();
    expect(notaDaPromessa({ ...x, prazo: null }, { ...y, prazo: null })).toBeNull();
  });

  it("term null × null with different texts does not match", () => {
    expect(notaDaPromessa(promise("verificar o estoque"), promise("retornar com o orçamento"))).toBeNull();
  });
});

describe("intentions", () => {
  it("'want to reschedule' × 'want to cancel' → 0 in common (J = 1/3)", () => {
    expect(jaccard("quer remarcar", "quer cancelar")).toBeCloseTo(1 / 3, 5);
    expect(notaDaIntencao(intention("quer remarcar"), intention("quer cancelar"))).toBeNull();
    const m = medirPar(
      closing({ declaracao: { intencoes: [intention("quer remarcar")], promessas: [], nada_a_declarar: false } }),
      closing({ declaracao: { intencoes: [intention("quer cancelar")], promessas: [], nada_a_declarar: false } }),
      null,
    );
    expect(m.intencoes_atual).toBe(1);
    expect(m.intencoes_em_comum).toBe(0);
  });
});

describe("retention of previous summary", () => {
  it("the previous summary has 'R$ 1,200', '12/11' and 'Joana'; arm loses '12/11' → 3 previous, 2 retained", () => {
    const previous = closing({ rolling_summary: "cliente quer pagar R$ 1.200 até 12/11 e falou com Joana." });
    expect([...entidades(previous.rolling_summary)].sort()).toEqual(["12/11", "joana", "r$1.200"]);
    const current = closing({ rolling_summary: "Joana confirmou: pagamento de R$ 1.200 até 12/11." });
    const braco = closing({ rolling_summary: "Joana confirmou o pagamento de R$1.200 no mês que vem." });
    const m = medirPar(current, braco, previous);
    expect(m.entidades_anteriores).toBe(3);
    expect(m.retidas_atual).toBe(3);
    expect(m.retidas_braco).toBe(2);
  });

  it("no previous summary, nothing to retain", () => {
    const m = medirPar(closing(), closing(), null);
    expect([m.entidades_anteriores, m.retidas_atual, m.retidas_braco]).toEqual([0, 0, 0]);
  });
});

describe("the other measurements of the pair", () => {
  it("missing declaration, nothing_to_declare, null next_action and summary similarity", () => {
    const current = closing({ next_action: null, rolling_summary: "cliente quer remarcar a consulta" });
    const braco = closing({ declaracao: undefined, rolling_summary: "cliente quer remarcar a consulta" });
    const m = medirPar(current, braco, null);
    expect(m.declaracao_ausente_atual).toBe(false);
    expect(m.declaracao_ausente_braco).toBe(true);
    expect(m.nada_atual).toBe(true);
    expect(m.nada_braco).toBeNull();
    expect(m.next_nulo_atual).toBe(true);
    expect(m.next_nulo_braco).toBe(false);
    expect(m.similaridade_resumo).toBe(1);
  });
});

describe("non-inferiority (design ratio estimator)", () => {
  it("arm equal to control: delta 0 and limit 0", () => {
    expect(naoInferioridade([{ n: 2, braco: 2, controle: 2 }, { n: 1, braco: 1, controle: 1 }])).toEqual({
      n: 3,
      delta: 0,
      limite_inferior: 0,
    });
  });

  it("arm loss: negative delta and limit below it; no sample, null", () => {

    const r = naoInferioridade([{ n: 2, braco: 1, controle: 2 }, { n: 2, braco: 2, controle: 2 }]);
    expect(r?.n).toBe(4);
    expect(r?.delta).toBeCloseTo(-0.25, 10);
    expect(r?.limite_inferior).toBeCloseTo(-0.25 - (1.96 * Math.sqrt(0.5)) / 4, 10);
    expect(naoInferioridade([{ n: 0, braco: 0, controle: 0 }])).toBeNull();
  });
});

describe("evaluate a corpus conversation", () => {
  const VALIDO = JSON.stringify(
    closing({
      rolling_summary: "SEGREDO-DO-RESUMO Joana",
      declaracao: { intencoes: [intention("SEGREDO-DA-INTENCAO")], promessas: [promise("SEGREDO-DA-PROMESSA")], nada_a_declarar: false },
    }),
  );
  const conversation: ConversaDoCorpus = {
    id: "c1",
    system: "system do agente",
    mensagens: [{ role: "user", content: "oi, quero remarcar" }],
    anterior: closing({ rolling_summary: "falou com Joana" }),
  };

  it("⭐ current, control and shadow receive the SAME request; the arm that refuses twice comes out 'refused', and the result only has numbers", async () => {
    const orders: Array<{ modelo: string; system: string; mensagens: MensagemDoFechamento[] }> = [];
    const call = vi.fn(async (template: string, system: string, messages: MensagemDoFechamento[]) => {
      orders.push({ modelo: template, system, mensagens: messages });
      return { text: template === "barato" ? "sem json" : VALIDO };
    });
    const r = await avaliarConversa(conversation, call, { agente: "agente", economico: "barato" });


    expect(orders.map((p) => p.modelo)).toEqual(["agente", "agente", "barato", "barato"]);
    const base = [...conversation.mensagens, { role: "user", content: CHECKPOINT_INSTRUCTION }];
    expect(orders[0]!.mensagens).toEqual(base);
    expect(orders[1]!.mensagens).toEqual(base);
    expect(orders[2]!.mensagens).toEqual(base);
    expect(orders.every((p) => p.system === "system do agente")).toBe(true);

    expect(r.atual).toEqual({ modelo: "agente", formato: "ok" });
    expect(r.bracos.map((b) => [b.braco, b.formato])).toEqual([
      ["controle", "ok"],
      ["sombra", "recusado"],
    ]);
    expect(r.bracos[0]!.medida?.promessas_em_comum).toBe(1);
    expect(r.bracos[0]!.medida?.retidas_braco).toBe(1);
    expect(r.bracos[1]!.medida).toBeNull();
    expect(JSON.stringify(r)).not.toMatch(/SEGREDO|quero remarcar|Joana/);
  });

  it("supplier failure in the arm comes out 'failed' and does not overturn the assessment; formatless current does not waste your arms", async () => {
    const failureInCheap = vi.fn(async (template: string) => {
      if (template === "barato") throw new Error("provider 503");
      return { text: VALIDO };
    });
    const r = await avaliarConversa(conversation, failureInCheap, { agente: "agente", economico: "barato" });
    expect(r.bracos.find((b) => b.braco === "sombra")?.formato).toBe("falhou");

    const currentRefusal = vi.fn(async () => ({ text: "sem json" }));
    const withoutCurrent = await avaliarConversa(conversation, currentRefusal, { agente: "agente", economico: "barato" });
    expect(withoutCurrent.atual.formato).toBe("recusado");
    expect(withoutCurrent.bracos).toEqual([]);
    expect(currentRefusal).toHaveBeenCalledTimes(2);
  });

  it("the corpus summary joins the valid pairs of shadow and control", async () => {
    const call = async () => ({ text: VALIDO });
    const reviews = [
      await avaliarConversa(conversation, call, { agente: "agente", economico: "barato" }),
      await avaliarConversa({ ...conversation, id: "c2" }, call, { agente: "agente", economico: "barato" }),
    ];
    const summary = resumir(reviews);
    expect(summary.conversas).toBe(2);
    expect(summary.pares_validos).toBe(2);
    expect(summary.formato.sombra).toEqual({ ok: 2, corrigido: 0, recusado: 0, falhou: 0 });
    expect(summary.promessas).toEqual({ n: 2, delta: 0, limite_inferior: 0 });
    expect(summary.prazos).toBeNull();
    expect(summary.retencao).toEqual({ n: 2, delta: 0, limite_inferior: 0 });
  });
});

describe("the script runs without Supabase variables", () => {
  const ROOT = join(__dirname, "..", "..");

  const TSX_CLI = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
  const DIR = mkdtempSync(join(tmpdir(), "avaliar-fechamento-"));
  afterAll(() => rmSync(DIR, { recursive: true, force: true }));

  it("the evaluation output ceiling is the seam pattern", () => {
    expect(TETO_DE_SAIDA_DA_AVALIACAO).toBe(TETO_DE_SAIDA_PADRAO);
  });



  it("with a clean environment, it loads everything and stops at the invalid corpus", { timeout: 150_000 }, () => {
    const corpus = join(DIR, "corpus.json");
    const outputJson = join(DIR, "saida.json");
    writeFileSync(corpus, JSON.stringify([{ id: "c1" }]));
    const r = spawnSync(process.execPath, [TSX_CLI, join("scripts", "avaliar-fechamento.ts")], {
      cwd: ROOT,

      env: {
        NODE_ENV: "test",
        PATH: process.env.PATH ?? "",
        HOME: process.env.HOME ?? "",
        CORPUS: corpus,
        SAIDA: outputJson,
        PROVEDOR: "anthropic",
        MODELO_AGENTE: "modelo-do-agente",
        MODELO_ECONOMICO: "modelo-economico",

        PRECOS: join(DIR, "precos-que-nao-existem.json"),
        TETO_USD: "1",
        ANTHROPIC_API_KEY: "chave-falsa-que-nunca-sai-daqui",
      },
      encoding: "utf8",
      timeout: 120_000,
    });
    const output = `${r.stdout ?? ""}${r.stderr ?? ""}`;
    expect(output, "o roteiro carregou lib/env.ts").not.toContain("Variáveis de ambiente inválidas");

    expect(output, output).toContain("mensagens");
    expect(r.status, output).toBe(1);
    expect(existsSync(outputJson)).toBe(false);
  });
});
