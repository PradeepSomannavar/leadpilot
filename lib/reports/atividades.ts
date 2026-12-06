import { contactLabel } from "@/lib/contacts/rotulo-do-contato";
import type { PipelineVocabulary } from "@/lib/kanban/types";
import { resolveVocabulary } from "@/lib/kanban/vocabulary";
import {
  activityLabel,
  actorName,
  actorShape,
  type ActivityActorShape,
} from "@/lib/leads/activity-vocabulary";


export interface RawActor {
  actor_kind: string | null;
  user_id: string | null;
  agent_id: string | null;
  count: number;
}

export interface RawType {
  type: string;
  count: number;
}

export interface RawDay {
  date: string;
  count: number;
}

export interface RawItem {
  id: string;
  type: string;
  performed_at: string;
  actor_kind: string | null;
  user_id: string | null;
  agent_id: string | null;
  reason: string | null;
  lead_id: string | null;
  lead_title: string | null;
  contact_id: string | null;
  contact_display_name: string | null;
  contact_name: string | null;
  contact_phone: string | null;
}

export interface RawReport {
  total: number;
  by_actor: RawActor[];
  by_type: RawType[];
  daily: RawDay[];
  items: RawItem[];
  items_truncated: boolean;
}


export interface SummaryByOrigin {
  pessoas: number;
  agentes: number;
  automatico: number;
}

export interface ActorRow {
  chave: string;
  nome: string;
  actorKind: string | null;
  forma: ActivityActorShape;
  userId: string | null;
  agentId: string | null;
  quantidade: number;
  fatia: number;
}

export interface TypeRow {
  type: string;
  rotulo: string;
  quantidade: number;
  fatia: number;
}

export interface DayRow {
  data: string;
  rotulo: string;
  quantidade: number;
}

export interface ActivityRow {
  id: string;
  type: string;
  rotulo: string;
  quando: string;
  atorNome: string;
  atorForma: ActivityActorShape;
  motivo: string | null;
  negocioId: string | null;
  negocioTitulo: string | null;
  contatoId: string | null;
  contatoNome: string | null;
}

export interface ActivityReport {
  total: number;
  resumo: SummaryByOrigin;
  atores: ActorRow[];
  tipos: TypeRow[];
  dias: DayRow[];
  atividades: ActivityRow[];
  truncado: boolean;
  vocabulario: Required<PipelineVocabulary>;
}

export interface KnownNames {
  usuarios: Record<string, string | null>;
  agentes: Record<string, string | null>;
}

export interface ReportContext {
  nomes: KnownNames;
  vocabulary: PipelineVocabulary | null | undefined;
  t?: (text: string) => string;
}

function sliceOf(quantity: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((quantity / total) * 100);
}

function sourceOfActor(actorKind: string | null): keyof SummaryByOrigin {
  if (actorKind === "user") return "pessoas";
  if (actorKind === "ai") return "agentes";
  return "automatico";
}

export function dayLabel(iso: string): string {
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

export function periodWindow(days: number, now: Date): { de: Date; ate: Date } {
  const until = new Date(now.getTime());
  const of = new Date(until.getTime() - days * 24 * 60 * 60 * 1000);
  return { de: of, ate: until };
}

export function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function buildReport(
  raw: RawReport,
  ctx: ReportContext,
): ActivityReport {
  const t = ctx.t ?? ((textLocal: string) => textLocal);
  const vocabularyLocal = resolveVocabulary(ctx.vocabulary);

  const summary: SummaryByOrigin = { pessoas: 0, agentes: 0, automatico: 0 };
  for (const a of raw.by_actor) {
    summary[sourceOfActor(a.actor_kind)] += a.count;
  }

  const nameOfActor = (
    actorKind: string | null,
    userId: string | null,
    agentId: string | null,
  ): string =>
    actorName(
      actorKind,
      {
        agente: agentId ? ctx.nomes.agentes[agentId] : null,
        usuario: userId ? ctx.nomes.usuarios[userId] : null,
      },
      t,
    );

  const actors: ActorRow[] = raw.by_actor.map((a) => ({
    chave: `${a.actor_kind ?? "-"}:${a.user_id ?? "-"}:${a.agent_id ?? "-"}`,
    nome: nameOfActor(a.actor_kind, a.user_id, a.agent_id),
    actorKind: a.actor_kind,
    forma: actorShape(a.actor_kind),
    userId: a.user_id,
    agentId: a.agent_id,
    quantidade: a.count,
    fatia: sliceOf(a.count, raw.total),
  }));

  const types: TypeRow[] = raw.by_type.map((tp) => ({
    type: tp.type,
    rotulo: t(activityLabel(tp.type)),
    quantidade: tp.count,
    fatia: sliceOf(tp.count, raw.total),
  }));

  const daysLocal: DayRow[] = raw.daily.map((d) => ({
    data: d.date,
    rotulo: dayLabel(d.date),
    quantidade: d.count,
  }));

  const activities: ActivityRow[] = raw.items.map((i) => ({
    id: i.id,
    type: i.type,
    rotulo: t(activityLabel(i.type)),
    quando: i.performed_at,
    atorNome: nameOfActor(i.actor_kind, i.user_id, i.agent_id),
    atorForma: actorShape(i.actor_kind),
    motivo: i.reason,
    negocioId: i.lead_id,
    negocioTitulo: i.lead_title,
    contatoId: i.contact_id,
    contatoNome: i.contact_id
      ? contactLabel({
          display_name: i.contact_display_name,
          name: i.contact_name,
          phone_number: i.contact_phone,
        })
      : null,
  }));

  return {
    total: raw.total,
    resumo: summary,
     atores: actors,
    tipos: types,
    dias: daysLocal,
    atividades: activities,
    truncado: raw.items_truncated,
    vocabulario: vocabularyLocal,
  };
}
