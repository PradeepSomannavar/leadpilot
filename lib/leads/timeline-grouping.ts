import type { TimelineItemView } from "@/lib/types/contacts";




const NEVER_COLLAPSES = new Set([
  "next_action_approved",
  "next_action_dismissed",


  "reactivation_accepted",
  "reactivation_dismissed",
  "reactivation_expired",


  "followup_paused",
  "followup_resumed",
  "followup_snoozed",
  "followup_step_skipped",
]);


const WINDOW_MS = 60_000;

export type BlocoDaTimeline =
  | { tipo: "item"; item: TimelineItemView; aoVivo: boolean }
  | {
      tipo: "grupo";

      actorKind: string;
      itens: TimelineItemView[];
    }
  | {

      tipo: "dia";

      dia: string;
      rotulo: string;
      itens: TimelineItemView[];
    };


const LIMIT_OF_BLOCKS = 12;

function keyOfActor(item: TimelineItemView): string {
  return `${item.actor_kind ?? "desconhecido"}:${item.actor_agent_id ?? item.performed_by_user_id ?? ""}`;
}

function instant(item: TimelineItemView): number {
  return new Date(item.performed_at).getTime();
}


export function agrupaTimeline(
  items: TimelineItemView[],
  reachedLive: Set<string> = new Set(),


  language: string = "pt-BR",
): BlocoDaTimeline[] {
  const fine = groupFinely(items, reachedLive);
  return fine.length <= LIMIT_OF_BLOCKS ? fine : groupByDay(items, reachedLive, language);
}


function dayOf(item: TimelineItemView, language: string): { chave: string; rotulo: string } {
  const d = new Date(item.performed_at);
  const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  let label: string;
  try {
    label = new Intl.DateTimeFormat(language, {
      weekday: "long",
      day: "2-digit",
      month: "short",
    }).format(d);
  } catch {
    label = key;
  }
  return { chave: key, rotulo: label };
}


function groupByDay(
  items: TimelineItemView[],
  reachedLive: Set<string>,
  language: string,
): BlocoDaTimeline[] {


  const blocks: BlocoDaTimeline[] = [];
  const byDay = new Map<string, BlocoDaTimeline & { tipo: "dia" }>();
  for (const item of items) {
    const live = reachedLive.has(item.id);
    if (live || NEVER_COLLAPSES.has(item.type)) {
      blocks.push({ tipo: "item", item, aoVivo: live });
      continue;
    }
    const { chave: key, rotulo: label } = dayOf(item, language);
    const existing = byDay.get(key);
    if (existing) {
      existing.itens.push(item);
      continue;
    }
    const newValue = { tipo: "dia" as const, dia: key, rotulo: label, itens: [item] };
    byDay.set(key, newValue);
    blocks.push(newValue);
  }
  return blocks;
}


function groupFinely(
  items: TimelineItemView[],
  reachedLive: Set<string>,
): BlocoDaTimeline[] {
  const blocks: BlocoDaTimeline[] = [];

  for (const item of items) {
    const live = reachedLive.has(item.id);
    const isolated = live || NEVER_COLLAPSES.has(item.type);

    if (isolated) {
      blocks.push({ tipo: "item", item, aoVivo: live });
      continue;
    }

    const last = blocks[blocks.length - 1];
    const canMerge =
      last !== undefined &&
      last.tipo === "grupo" &&
      last.actorKind === keyOfActor(item) &&
      Math.abs(instant(last.itens[last.itens.length - 1]!) - instant(item)) <= WINDOW_MS;

    if (canMerge && last.tipo === "grupo") {
      last.itens.push(item);
      continue;
    }



    blocks.push({ tipo: "grupo", actorKind: keyOfActor(item), itens: [item] });
  }

  return blocks;
}


export function ehBlocoColapsavel(b: BlocoDaTimeline): boolean {
  return b.tipo === "grupo" && b.itens.length > 1;
}


export function ehBlocoDeDia(b: BlocoDaTimeline): boolean {
  return b.tipo === "dia" && b.itens.length > 1;
}
