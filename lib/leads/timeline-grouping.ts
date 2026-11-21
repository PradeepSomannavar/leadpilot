import type { TimelineItemView } from "@/lib/types/contacts";

/** O agrupamento da timeline do dossiê. */

/** Tipos que NUNCA colapsam: contêm decisão humana, não relato. */
const NUNCA_COLAPSA = new Set([
  "next_action_approved",
  "next_action_dismissed",
  // A reativação segue a mesma regra: são as linhas que registram alguém
  // DECIDINDO.
  "reactivation_accepted",
  "reactivation_dismissed",
  "reactivation_expired",
  // As quatro intervenções no follow-up (0145) entram pelo MESMO critério, e não
  // por analogia:
  "followup_paused",
  "followup_resumed",
  "followup_snoozed",
  "followup_step_skipped",
]);

/** Janela do agrupamento. O contrato fala em "mesmo minuto". */
const JANELA_MS = 60_000;

export type BlocoDaTimeline =
  | { tipo: "item"; item: TimelineItemView; aoVivo: boolean }
  | {
      tipo: "grupo";
      /** Quem agiu — o rótulo do bloco sai daqui. */
      actorKind: string;
      itens: TimelineItemView[];
    }
  | {
      /** Bloco GROSSO: um dia inteiro. Só existe em timeline longa (ver `agrupaTimeline`). */
      tipo: "dia";
      /** Chave estável do dia, para React e para testes. */
      dia: string;
      rotulo: string;
      itens: TimelineItemView[];
    };

/** Acima de quantos blocos a lista deixa de informar e passa a ser parede. */
const LIMITE_DE_BLOCOS = 12;

function chaveDoAtor(item: TimelineItemView): string {
  return `${item.actor_kind ?? "desconhecido"}:${item.actor_agent_id ?? item.performed_by_user_id ?? ""}`;
}

function instante(item: TimelineItemView): number {
  return new Date(item.performed_at).getTime();
}

/** Agrupa a timeline já ordenada (mais recente primeiro, como a rota devolve). */
export function agrupaTimeline(
  itens: TimelineItemView[],
  chegouAoVivo: Set<string> = new Set(),
  // O idioma atravessa até `diaDe`, que é quem imprime "24 de jul.". Default
  // para o padrão do produto: chamador que ainda não passa continua como antes.
  idioma: string = "pt-BR",
): BlocoDaTimeline[] {
  const fino = agrupaFino(itens, chegouAoVivo);
  return fino.length <= LIMITE_DE_BLOCOS ? fino : agrupaPorDia(itens, chegouAoVivo, idioma);
}

/** O dia do item no fuso de quem lê — "24 de jul." é o que a pessoa reconhece. */
function diaDe(item: TimelineItemView, idioma: string): { chave: string; rotulo: string } {
  const d = new Date(item.performed_at);
  const chave = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  let rotulo: string;
  try {
    rotulo = new Intl.DateTimeFormat(idioma, {
      weekday: "long",
      day: "2-digit",
      month: "short",
    }).format(d);
  } catch {
    rotulo = chave;
  }
  return { chave, rotulo };
}

/** O agrupamento GROSSO — um bloco por dia. */
function agrupaPorDia(
  itens: TimelineItemView[],
  chegouAoVivo: Set<string>,
  idioma: string,
): BlocoDaTimeline[] {
  // `idioma` por PARÂMETRO, não por hook: este módulo é puro e roda também
  // fora de componente.
  const blocos: BlocoDaTimeline[] = [];
  const porDia = new Map<string, BlocoDaTimeline & { tipo: "dia" }>();
  for (const item of itens) {
    const aoVivo = chegouAoVivo.has(item.id);
    if (aoVivo || NUNCA_COLAPSA.has(item.type)) {
      blocos.push({ tipo: "item", item, aoVivo });
      continue;
    }
    const { chave, rotulo } = diaDe(item, idioma);
    const existente = porDia.get(chave);
    if (existente) {
      existente.itens.push(item);
      continue;
    }
    const novo = { tipo: "dia" as const, dia: chave, rotulo, itens: [item] };
    porDia.set(chave, novo);
    blocos.push(novo);
  }
  return blocos;
}

/** O agrupamento fino: por ator, dentro da mesma janela. */
function agrupaFino(
  itens: TimelineItemView[],
  chegouAoVivo: Set<string>,
): BlocoDaTimeline[] {
  const blocos: BlocoDaTimeline[] = [];

  for (const item of itens) {
    const aoVivo = chegouAoVivo.has(item.id);
    const isolado = aoVivo || NUNCA_COLAPSA.has(item.type);

    if (isolado) {
      blocos.push({ tipo: "item", item, aoVivo });
      continue;
    }

    const ultimo = blocos[blocos.length - 1];
    const podeJuntar =
      ultimo !== undefined &&
      ultimo.tipo === "grupo" &&
      ultimo.actorKind === chaveDoAtor(item) &&
      Math.abs(instante(ultimo.itens[ultimo.itens.length - 1]!) - instante(item)) <= JANELA_MS;

    if (podeJuntar && ultimo.tipo === "grupo") {
      ultimo.itens.push(item);
      continue;
    }

    // Um item sozinho vira grupo de um; quem renderiza decide mostrar o bloco
    // só a partir de dois.
    blocos.push({ tipo: "grupo", actorKind: chaveDoAtor(item), itens: [item] });
  }

  return blocos;
}

/** Um grupo só é apresentado como bloco quando tem mais de um item. */
export function ehBlocoColapsavel(b: BlocoDaTimeline): boolean {
  return b.tipo === "grupo" && b.itens.length > 1;
}

/** Bloco de dia com um item só não vira bloco: vira a própria linha. */
export function ehBlocoDeDia(b: BlocoDaTimeline): boolean {
  return b.tipo === "dia" && b.itens.length > 1;
}
