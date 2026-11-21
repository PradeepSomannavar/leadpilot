/** A ESCADA DE TOQUES — a forma que todo modelo de reengajamento tem. */
import type { FlowGraph, FlowNode, FlowEdge } from "@/lib/followup/graph-schema";

/** Um toque: a mensagem que sai e quanto tempo se espera ANTES dela. */
export interface Toque {
  /** Espera antes de mandar. Ausente = manda assim que o gatilho dispara. */
  esperaAntesMs?: number;
  /** O texto, exatamente como o paciente lê. Sem variável: o modo `text` não interpola nada. */
  texto: string;
  /** Rótulo do nó no construtor — é o que a pessoa vê no canvas. */
  rotulo: string;
}

export interface EscadaSpec {
  toques: Toque[];
  /** Quanto cada nó de resposta segura a inscrição antes de seguir por "sem resposta". */
  prazoDeRespostaMs: number;
  /** O ramo que fecha o fluxo como ganho — o que o paciente escreve quando topa. */
  sim: { rotulo: string; padrao: string };
  /** Nota do fim "o paciente respondeu": quem assume dali em diante. */
  notaDeResposta: string;
}

const COLUNA = 260;

/**
 * Monta a escada. Os ids são estáveis e legíveis (`msg-1`, `resposta-1`) porque
 * eles aparecem no dossiê da inscrição e nas mensagens de erro do publish …
 */
export function montarEscada(spec: EscadaSpec): FlowGraph {
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  let coluna = 0;
  const x = () => COLUNA * coluna++;

  const INICIO = "inicio";
  const FIM_MARCOU = "fim-marcou";
  const FIM_RESPONDEU = "fim-respondeu";
  const FIM_ESGOTOU = "fim-esgotou";

  nodes.push({ id: INICIO, type: "trigger", label: "Start", position: { x: x(), y: 0 }, config: {} });

  spec.toques.forEach((toque, i) => {
    const n = i + 1;
    // ⚠️ SÓ O PRIMEIRO DEGRAU PENDURA NO GATILHO. Do segundo em diante quem liga
    // é a saída "sem resposta" do degrau anterior, lá embaixo — e é uma aresta …
    let anterior = i === 0 ? INICIO : null;

    if (toque.esperaAntesMs !== undefined) {
      const espera = `espera-${n}`;
      nodes.push({
        id: espera,
        type: "wait",
        label: rotuloDaEspera(toque.esperaAntesMs),
        position: { x: x(), y: 0 },
        config: { mode: "fixed", duration_ms: toque.esperaAntesMs },
      });
      if (anterior) edges.push(aresta(anterior, espera));
      anterior = espera;
    }

    const msg = `msg-${n}`;
    nodes.push({
      id: msg,
      type: "action",
      label: toque.rotulo,
      position: { x: x(), y: 0 },
      config: { mode: "text", body: toque.texto },
    });
    if (anterior) edges.push(aresta(anterior, msg));

    const resposta = `resposta-${n}`;
    nodes.push({
      id: resposta,
      type: "match_reply",
      label: "Waits for the reply",
      position: { x: x(), y: 0 },
      config: {
        branches: [{ id: "topou", label: spec.sim.rotulo, op: "contains", pattern: spec.sim.padrao }],
        grace_timeout_ms: spec.prazoDeRespostaMs,
      },
    });
    edges.push(aresta(msg, resposta));

    // O ramo declarado fecha como ganho; qualquer outra resposta encerra o fluxo
    // e devolve a conversa a quem atende.
    edges.push(aresta(resposta, FIM_MARCOU, { type: "branch", branch_id: "topou" }));
    edges.push(aresta(resposta, FIM_RESPONDEU, { type: "always" }));

    if (i === spec.toques.length - 1) {
      edges.push(aresta(resposta, FIM_ESGOTOU, { type: "branch", branch_id: "no_reply" }));
    }
  });

  const xFim = COLUNA * coluna;
  nodes.push(
    {
      id: FIM_MARCOU,
      type: "end",
      label: "Fim: quis marcar",
      position: { x: xFim, y: -200 },
      config: { outcome: "converted" },
    },
    {
      id: FIM_RESPONDEU,
      type: "end",
      label: "Fim: respondeu",
      position: { x: xFim, y: 0 },
      config: { outcome: "custom", note: spec.notaDeResposta },
    },
    {
      id: FIM_ESGOTOU,
      type: "end",
      label: "End: no reply",
      position: { x: xFim, y: 200 },
      config: { outcome: "exhausted" },
    },
  );

  // "Sem resposta" de um toque que não é o último cai no próximo degrau — é a
  // espinha da escada, e por isso é ligada depois que todos os nós existem.
  spec.toques.forEach((_, i) => {
    if (i === spec.toques.length - 1) return;
    const proximo = spec.toques[i + 1]!;
    const alvo = proximo.esperaAntesMs !== undefined ? `espera-${i + 2}` : `msg-${i + 2}`;
    edges.push(aresta(`resposta-${i + 1}`, alvo, { type: "branch", branch_id: "no_reply" }));
  });

  return { nodes, edges };
}

function aresta(
  source: string,
  target: string,
  condition: FlowEdge["condition"] = { type: "always" },
): FlowEdge {
  const sufixo = condition.type === "branch" ? condition.branch_id : "segue";
  return { id: `${source}__${target}__${sufixo}`, source, target, priority: 0, condition };
}

const DIA_MS = 86_400_000;
const HORA_MS = 3_600_000;

/** O rótulo do nó de espera, em dias ou horas — é o que a pessoa lê no canvas. */
export function rotuloDaEspera(ms: number): string {
  if (ms >= DIA_MS) {
    const dias = Math.round(ms / DIA_MS);
    return dias === 1 ? "Espera 1 dia" : `Espera ${dias} dias`;
  }
  const horas = Math.max(1, Math.round(ms / HORA_MS));
  return horas === 1 ? "Espera 1 hora" : `Espera ${horas} horas`;
}
