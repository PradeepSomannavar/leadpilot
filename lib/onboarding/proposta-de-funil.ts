/** O QUADRO DE CLIENTES PROPOSTO — as regras, sem tocar no banco e sem chamar IA. */
import { LEAD_STAGES, type LeadStage } from "@/lib/agent-engine/agent/lead-state";
import { chaveDeNome } from "@/lib/leads/stage-editing";

/** Uma coluna do quadro, do jeito que a pessoa a lê na tela. */
export interface EtapaProposta {
  /** O que aparece no topo da coluna. */
  nome: string;
  /**
   * Quando o funcionário move o cliente para cá. `null` = coluna que só pessoas
   * movem, e isso é resposta, não pendência:
   */
  passo: LeadStage | null;
}

export interface PropostaDeFunil {
  /** O nome do quadro. "Pedidos" numa clínica é o defeito de origem. */
  nome: string;
  etapas: EtapaProposta[];
}

/**
 * O teto não é estético: um quadro com 12 colunas não cabe na tela do celular do
 * dono, e a primeira coisa que ele faz é parar de usar.
 */
export const MIN_ETAPAS = 4;
export const MAX_ETAPAS = 8;

function ehPasso(v: unknown): v is LeadStage {
  return typeof v === "string" && (LEAD_STAGES as readonly string[]).includes(v);
}

function limpar(texto: unknown): string {
  return typeof texto === "string" ? texto.replace(/\s+/g, " ").trim() : "";
}

/** Arruma o que dá para arrumar, sem inventar conteúdo. */
export function normalizarProposta(bruta: {
  nome?: unknown;
  etapas?: unknown;
}): PropostaDeFunil {
  const etapasBrutas = Array.isArray(bruta.etapas) ? bruta.etapas : [];

  const nomesUsados = new Set<string>();
  const passosUsados = new Set<LeadStage>();
  const etapas: EtapaProposta[] = [];

  for (const item of etapasBrutas) {
    if (etapas.length >= MAX_ETAPAS) break;
    const registro = (item ?? {}) as { nome?: unknown; passo?: unknown };

    const nome = limpar(registro.nome);
    if (!nome) continue;
    // Duas colunas que a pessoa leria como a mesma ("Pós-venda" e "Pos venda")
    // viram uma. A segunda não é renomeada com sufixo:
    const chave = chaveDeNome(nome);
    if (nomesUsados.has(chave)) continue;
    nomesUsados.add(chave);

    // Passo repetido: o índice `uniq_crm_stages_pipeline_hint` é uma etapa por
    // passo.
    let passo: LeadStage | null = ehPasso(registro.passo) ? registro.passo : null;
    if (passo && passosUsados.has(passo)) passo = null;
    if (passo) passosUsados.add(passo);

    etapas.push({ nome, passo });
  }

  return { nome: limpar(bruta.nome), etapas };
}

export type ResultadoDaProposta =
  | { ok: true; proposta: PropostaDeFunil }
  | { ok: false; erros: string[] };

/** Recusa a proposta que não vira um funil usável. */
export function validarProposta(p: PropostaDeFunil): ResultadoDaProposta {
  const erros: string[] = [];

  if (!p.nome) erros.push("The board needs a name.");

  if (p.etapas.length < MIN_ETAPAS) {
    erros.push(
      `A board with ${p.etapas.length} ${p.etapas.length === 1 ? "coluna" : "colunas"} doesn't tell the story of a sale — the minimum is ${MIN_ETAPAS}.`,
    );
  }

  // Sem etapa de ganho, `/leads/[id]/win` responde 422 `pipeline_no_won_stage` e
  // nenhum negócio deste tenant consegue ser fechado.
  if (!p.etapas.some((e) => e.passo === "won")) {
    erros.push("The column where the deal is closed is missing.");
  }
  // Sem etapa de perda, o funcionário não tem para onde mandar quem desistiu — e
  // o card fica para sempre numa coluna do meio, inflando o quadro.
  if (!p.etapas.some((e) => e.passo === "lost")) {
    erros.push("The column for those who didn't close is missing.");
  }

  return erros.length === 0 ? { ok: true, proposta: p } : { ok: false, erros };
}

/** Uma linha de `crm_stages`, do jeito que a gravação precisa dela. */
export interface EtapaParaGravar {
  nome: string;
  slug: string;
  position: number;
  is_won: boolean;
  is_lost: boolean;
  agent_stage_hint: LeadStage | null;
}

/** A proposta traduzida nas linhas do banco. */
export function etapasParaGravar(
  p: PropostaDeFunil,
  slugDeNome: (nome: string, existentes: string[]) => string,
): EtapaParaGravar[] {
  const slugs: string[] = [];
  return p.etapas.map((e, i) => {
    const slug = slugDeNome(e.nome, slugs);
    slugs.push(slug);
    return {
      nome: e.nome,
      slug,
      position: (i + 1) * 1000,
      is_won: e.passo === "won",
      is_lost: e.passo === "lost",
      agent_stage_hint: e.passo,
    };
  });
}
