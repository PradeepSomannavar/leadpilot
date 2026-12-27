import type { ScoreBand } from "@/lib/kanban/score-band";
import { resolveLeadOwner, type OwnerDisplay } from "@/lib/kanban/owner";
import type { Lead } from "@/lib/types/leads";


export interface CardInput {
  id: string;
  title: string;
  valueCents: number | null;

  recurringValueCents?: number | null;

  recurringPeriod?: string | null;
  currency: string | null;
  owner: OwnerDisplay;

  stageName: string;

  hoursInStage: number | null;

  isCooling: boolean;

  nextAction?: { label: string } | null;

  reactivation?: { proposalId: string; expiresAt: string };

  probability?: number | null;

  band?: ScoreBand | null;

  scoreFactors?: Array<{ pontos: number; frase: string; ancora?: { kind: string; id: string } }>;
  scoreReason?: string | null;

  canonicalTag?: string | null;

  tags: string[];
}


export function buildCardInput(
  lead: Pick<
    Lead,
    | "id"
    | "title"
    | "value_cents"
    | "recurring_value_cents"
    | "recurring_period"
    | "currency"
    | "tags"
    | "stage_changed_at"
    | "created_at"
    | "owner_kind"
    | "owner_user_id"
    | "owner_agent_id"
    | "owner_agent"
    | "owner_user_name"
    | "owner_user_removed"
    | "next_action"
    | "score"
  >,
  opts: {
    stageName: string;
    ownerNames: Map<string, string | null> | undefined;

    coolingIds?: Set<string>;

    reactivations?: Map<string, { proposalId: string; expiresAt: string }>;

    canonicalTags?: string[];
    now?: Date;
  },
): CardInput {
  const reference = lead.stage_changed_at ?? lead.created_at;
  const now = opts.now ?? new Date();


  const hoursInStage = reference
    ? Math.max(0, (now.getTime() - new Date(reference).getTime()) / 3_600_000)
    : null;

  return {
    id: lead.id,
    title: lead.title,
    valueCents: lead.value_cents,


    recurringValueCents: lead.recurring_value_cents ?? null,
    recurringPeriod: lead.recurring_period ?? null,
    currency: lead.currency,
    owner: resolveLeadOwner(lead, opts.ownerNames),
    stageName: opts.stageName,
    hoursInStage,
    isCooling: opts.coolingIds?.has(lead.id) ?? false,


    reactivation: opts.reactivations?.get(lead.id),


    probability: lead.score ? lead.score.probability : null,
    band: lead.score ? lead.score.band : null,
    scoreReason: lead.score?.reason ?? null,
    scoreFactors: lead.score?.factors ?? [],


    nextAction: lead.next_action ? { label: lead.next_action.label } : null,
    canonicalTag: (opts.canonicalTags ?? []).find((t) => lead.tags.includes(t)) ?? null,
    tags: lead.tags,
  };
}


export type CardSlot =
  | { type: "awaiting"; label: string }
  | { type: "cooling"; label: string }
  | { type: "reactivation"; proposalId: string; expiresAt: string }
  | {
      type: "meter";
      probability: number;
      band: ScoreBand;
      reason: string;

      factors: Array<{ pontos: number; frase: string; ancora?: { kind: string; id: string } }>;
    }
  | { type: "idle" };

export interface CardState {
  kind: "awaiting" | "cooling" | "normal";

  border: "accent" | "warning" | "neutral";
  slot: CardSlot;

  showStageAge: boolean;
}


export function resolveCardState(
  input: CardInput,
  t: (text: string) => string = (text) => text,
): CardState {
  if (input.nextAction?.label) {
    return {
      kind: "awaiting",
      border: "accent",
      slot: { type: "awaiting", label: input.nextAction.label },
      showStageAge: true,
    };
  }



  if (input.reactivation) {
    return {
      kind: "cooling",
      border: "warning",
      slot: {
        type: "reactivation",
        proposalId: input.reactivation.proposalId,
        expiresAt: input.reactivation.expiresAt,
      },


      showStageAge: false,
    };
  }

  if (input.isCooling) {
    return {
      kind: "cooling",
      border: "warning",
      slot: { type: "cooling", label: coolingLabel(input.hoursInStage, t) },

      showStageAge: false,
    };
  }



  if (typeof input.probability === "number" && input.band) {
    return {
      kind: "normal",
      border: "neutral",
      slot: {
        type: "meter",
        probability: clampPercent(input.probability),
        band: input.band,
        reason: input.scoreReason ?? "",
        factors: (input.scoreFactors ?? []).slice(0, MAX_EVIDENCE),
      },
      showStageAge: true,
    };
  }



  return { kind: "normal", border: "neutral", slot: { type: "idle" }, showStageAge: true };
}


const MAX_EVIDENCE = 3;

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}


export function coolingLabel(
  hoursInStage: number | null,
  t: (text: string) => string = (text) => text,
): string {
  if (hoursInStage == null) return t("No response");
  const hours = Math.max(0, Math.floor(hoursInStage));
  if (hours >= 48) return `${t("No response for")} ${Math.floor(hours / 24)} ${t("days")}`;
  if (hours >= 1) return `${t("No response for")} ${hours}h`;
  return t("No response");
}


export function stageAgeLabel(
  hoursInStage: number | null,
  t: (text: string) => string = (text) => text,
): string {
  if (hoursInStage == null) return "";
  const hours = Math.floor(hoursInStage);
  if (hours >= 24) return `${Math.floor(hours / 24)}d`;
  if (hours >= 1) return `${hours}h`;
  return t("now");
}
