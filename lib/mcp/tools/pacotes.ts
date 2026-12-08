/** Camada de apresentacao do catalogo de tools — pacotes de capacidade e risco. */


export type ToolRisk = "seguro" | "atencao" | "critico";


export type ToolBundle =
  | "atender"
  | "vender"
  | "reter"
  | "escalar"
  | "organizar"
  | "evoluir";

export interface PackageMetadata {
  id: ToolBundle;
  rotulo: string;

  explicacao: string;

  ordem: number;
}

export const PACKAGES: ReadonlyArray<PackageMetadata> = [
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

export interface RiskMetadata {
  id: ToolRisk;
  rotulo: string;
  explicacao: string;
}

export const RISKS: ReadonlyArray<RiskMetadata> = [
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
 * do humano.
 */
export function isIncludedByPackage(risk: ToolRisk): boolean {
  return risk !== "critico";
}

export function packageMetadata(id: ToolBundle): PackageMetadata {
  const found = PACKAGES.find((p) => p.id === id);
  if (!found) throw new Error(`unknown package: ${id}`);
  return found;
}

export function riskMetadata(id: ToolRisk): RiskMetadata {
  const found = RISKS.find((r) => r.id === id);
  if (!found) throw new Error(`unknown risk: ${id}`);
  return found;
}
