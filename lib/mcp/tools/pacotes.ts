/**
 * Camada de apresentacao do catalogo de tools — pacotes de capacidade e risco.
 *
 * Existe porque o publico que configura um agente no DeskcommCRM e dono de
 * clinica, de loja, de imobiliaria — nao engenheiro. `crm_move_lead_stage` nao
 * configura nada para essa pessoa.
 *
 * Duas razoes para agrupar em PACOTES em vez de listar tool por tool:
 *   1. modelo — 60 tools num prompt degradam a escolha do LLM (erra a tool,
 *      gasta contexto, alucina argumento). O teto por agente e real — o numero
 *      dele mora em `TETO_TOOLS_POR_AGENTE` e ja mudou uma vez (20 -> 25), por
 *      isso nao se repete aqui.
 *   2. tela — 60 checkboxes destroem a configuracao para um leigo.
 * O checkbox por tool continua existindo em "modo avancado"; o pacote e o
 * caminho padrao.
 *
 * Este modulo e CLIENT-SAFE: zero import de zod, supabase ou next/headers.
 * Pode ser importado por Client Component.
 */

/** Quanto estrago a capacidade pode fazer — dirige a cerimonia na tela. */
export type ToolRisk = "seguro" | "atencao" | "critico";

/** Jornada de trabalho a que a capacidade pertence. Uma tool pode servir a mais de uma. */
export type ToolBundle =
  | "atender"
  | "vender"
  | "reter"
  | "escalar"
  | "organizar"
  | "evoluir";

export interface PacoteMeta {
  id: ToolBundle;
  rotulo: string;
  /** O que o agente passa a conseguir fazer quando este pacote e ligado. */
  explicacao: string;
  /** Ordem de exibicao — do mais comum ao mais avancado. */
  ordem: number;
}

export const PACOTES: ReadonlyArray<PacoteMeta> = [
  {
    id: "atender",
    rotulo: "Handle and reply",
    explicacao:
      "The agent reads the conversation, understands the history, and replies to the client without asking them to repeat what they already said.",
    ordem: 1,
  },
  {
    id: "vender",
    rotulo: "Sell and move the pipeline",
    explicacao:
      "The agent logs the opportunity, updates the deal, and moves the client through stages as the conversation progresses.",
    ordem: 2,
  },
  {
    id: "reter",
    rotulo: "Never lose the client",
    explicacao:
      "The agent schedules follow-ups and tracks who's gone cold, so no prospect is lost for lack of a reply.",
    ordem: 3,
  },
  {
    id: "escalar",
    rotulo: "Hand off to a human",
    explicacao:
      "The agent recognizes when it's not its job to resolve something, calls in a person, and hands over a summary of what already happened.",
    ordem: 4,
  },
  {
    id: "organizar",
    rotulo: "Organize the operation",
    explicacao:
      "The agent keeps things in order: tags, pipeline stages, automatic alerts, and work distribution.",
    ordem: 5,
  },
  {
    id: "evoluir",
    rotulo: "Learn and evolve",
    explicacao:
      "The agent checks what the company already knows, learns from conversations, and suggests improvements for you to approve.",
    ordem: 6,
  },
] as const;

export interface RiscoMeta {
  id: ToolRisk;
  rotulo: string;
  explicacao: string;
}

export const RISCOS: ReadonlyArray<RiscoMeta> = [
  {
    id: "seguro",
    rotulo: "View only",
    explicacao: "The agent only reads information. Nothing changes in the system.",
  },
  {
    id: "atencao",
    rotulo: "Changes data",
    explicacao:
      "The agent changes something in the system. You can see what changed and undo it from the screen.",
  },
  {
    id: "critico",
    rotulo: "Effect that can't be undone",
    explicacao:
      "The agent does something that leaves the system or can't be undone — like actually talking to the client. It must be turned on by you, one at a time.",
  },
] as const;

/**
 * Capacidade `critico` nunca entra ligada por pacote: exige marcacao explicita
 * do humano. Ligar "Atender e responder" nao pode, sozinho, dar ao agente o
 * direito de mandar mensagem para o cliente.
 */
export function entraPorPacote(risco: ToolRisk): boolean {
  return risco !== "critico";
}

export function pacoteMeta(id: ToolBundle): PacoteMeta {
  const found = PACOTES.find((p) => p.id === id);
  if (!found) throw new Error(`pacote desconhecido: ${id}`);
  return found;
}

export function riscoMeta(id: ToolRisk): RiscoMeta {
  const found = RISCOS.find((r) => r.id === id);
  if (!found) throw new Error(`risco desconhecido: ${id}`);
  return found;
}
