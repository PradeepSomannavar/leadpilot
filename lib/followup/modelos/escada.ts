
import type { FlowGraph, FlowNode, FlowEdge } from "@/lib/followup/graph-schema";


export interface Toque {

  esperaAntesMs?: number;

  texto: string;

  rotulo: string;
}

export interface EscadaSpec {
  toques: Toque[];

  prazoDeRespostaMs: number;

  sim: { rotulo: string; padrao: string };

  notaDeResposta: string;
}

const COLUMN = 260;


export function montarEscada(spec: EscadaSpec): FlowGraph {
  const nodes: FlowNode[] = [];
  const edges: FlowEdge[] = [];
  let column = 0;
  const x = () => COLUMN * column++;

  const START = "inicio";
  const END_BOOKED = "fim-marcou";
  const END_REPLIED = "fim-respondeu";
  const END_EXHAUSTED = "fim-esgotou";

  nodes.push({ id: START, type: "trigger", label: "Start", position: { x: x(), y: 0 }, config: {} });

  spec.toques.forEach((touch, i) => {
    const n = i + 1;


    let previous = i === 0 ? START : null;

    if (touch.esperaAntesMs !== undefined) {
      const wait = `espera-${n}`;
      nodes.push({
        id: wait,
        type: "wait",
        label: rotuloDaEspera(touch.esperaAntesMs),
        position: { x: x(), y: 0 },
        config: { mode: "fixed", duration_ms: touch.esperaAntesMs },
      });
      if (previous) edges.push(edge(previous, wait));
      previous = wait;
    }

    const msg = `msg-${n}`;
    nodes.push({
      id: msg,
      type: "action",
      label: touch.rotulo,
      position: { x: x(), y: 0 },
      config: { mode: "text", body: touch.texto },
    });
    if (previous) edges.push(edge(previous, msg));

    const reply = `resposta-${n}`;
    nodes.push({
      id: reply,
      type: "match_reply",
      label: "Waits for the reply",
      position: { x: x(), y: 0 },
      config: {
        branches: [{ id: "topou", label: spec.sim.rotulo, op: "contains", pattern: spec.sim.padrao }],
        grace_timeout_ms: spec.prazoDeRespostaMs,
      },
    });
    edges.push(edge(msg, reply));



    edges.push(edge(reply, END_BOOKED, { type: "branch", branch_id: "topou" }));
    edges.push(edge(reply, END_REPLIED, { type: "always" }));

    if (i === spec.toques.length - 1) {
      edges.push(edge(reply, END_EXHAUSTED, { type: "branch", branch_id: "no_reply" }));
    }
  });

  const xEnd = COLUMN * column;
  nodes.push(
    {
      id: END_BOOKED,
      type: "end",
      label: "Fim: quis marcar",
      position: { x: xEnd, y: -200 },
      config: { outcome: "converted" },
    },
    {
      id: END_REPLIED,
      type: "end",
      label: "Fim: respondeu",
      position: { x: xEnd, y: 0 },
      config: { outcome: "custom", note: spec.notaDeResposta },
    },
    {
      id: END_EXHAUSTED,
      type: "end",
      label: "End: no reply",
      position: { x: xEnd, y: 200 },
      config: { outcome: "exhausted" },
    },
  );



  spec.toques.forEach((_, i) => {
    if (i === spec.toques.length - 1) return;
    const next = spec.toques[i + 1]!;
    const targetLocal = next.esperaAntesMs !== undefined ? `espera-${i + 2}` : `msg-${i + 2}`;
    edges.push(edge(`resposta-${i + 1}`, targetLocal, { type: "branch", branch_id: "no_reply" }));
  });

  return { nodes, edges };
}

function edge(
  source: string,
  target: string,
  condition: FlowEdge["condition"] = { type: "always" },
): FlowEdge {
  const suffix = condition.type === "branch" ? condition.branch_id : "segue";
  return { id: `${source}__${target}__${suffix}`, source, target, priority: 0, condition };
}

const DAY_MS = 86_400_000;
const TIME_MS = 3_600_000;


export function rotuloDaEspera(ms: number): string {
  if (ms >= DAY_MS) {
    const days = Math.round(ms / DAY_MS);
    return days === 1 ? "Espera 1 dia" : `Espera ${days} dias`;
  }
  const hours = Math.max(1, Math.round(ms / TIME_MS));
  return hours === 1 ? "Espera 1 hora" : `Espera ${hours} horas`;
}
