import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChannelConversionInput } from "@/lib/channels/types";

export const META_EVENTS = [
  { valor: "LeadSubmitted", rotulo: "Lead submitted" },
  { valor: "QualifiedLead", rotulo: "Qualified lead" },
  { valor: "InitiateCheckout", rotulo: "Checkout started (quote)" },
  { valor: "AddToCart", rotulo: "Added to cart" },
  { valor: "ViewContent", rotulo: "Viewed content" },
] as const;

export type MetaEvent = (typeof META_EVENTS)[number]["valor"];

export const META_EVENT_VALUES = META_EVENTS.map((e) => e.valor) as [
  MetaEvent,
  ...MetaEvent[],
];

export const CHANNEL_STAGE_EVENTS = [
  "InitiateCheckout",
  "LeadSubmitted",
  "AddToCart",
  "QualifiedLead",
  "ViewContent",
] as const satisfies readonly (ChannelConversionInput["event"] & MetaEvent)[];

export function stageEventHasOutput(
  metaEvent: string,
  connectionDirectConfigured: boolean,
): boolean {
  return (
    connectionDirectConfigured ||
    (CHANNEL_STAGE_EVENTS as readonly string[]).includes(metaEvent)
  );
}

export function isMetaEvent(value: unknown): value is MetaEvent {
  return (
    typeof value === "string" && (META_EVENT_VALUES as readonly string[]).includes(value)
  );
}

export function metaEventLabel(valueLocal: string): string {
  return META_EVENTS.find((e) => e.valor === valueLocal)?.rotulo ?? valueLocal;
}

export function recommendedMetaEvent(
  nameOfStage: string,
  connectionDirectConfiguredLocal: boolean,
): MetaEvent | null {
  const name = nameOfStage.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (/orcament|propost|proposal|cotac/.test(name)) return "InitiateCheckout";
  if (/agend|consulta|visita|reuniao/.test(name)) return "LeadSubmitted";
  if (/qualific|qualified|interess|interest|diagnost|diagnos/.test(name)) {
    return stageEventHasOutput("QualifiedLead", connectionDirectConfiguredLocal) ? "QualifiedLead" : null;
  }
  return null;
}

const DEFAULT_OF_EVENT_OF_STAGE_META = /^meta_stage:[0-9a-f-]{36}$/;

export function metaStageEvent(stageId: string): `meta_stage:${string}` {
  return `meta_stage:${stageId}`;
}

export function isMetaStageEvent(nameLocal: unknown): nameLocal is `meta_stage:${string}` {
  return typeof nameLocal === "string" && DEFAULT_OF_EVENT_OF_STAGE_META.test(nameLocal);
}

export interface MetaConversionRule {
  id: string;
  stageId: string;
  eventName: string;
  metaEvent: MetaEvent;
  enabled: boolean;
  configuredAt: string;
}

interface RowOfRule {
  id: string;
  stage_id: string;
  event_name: string;
  meta_event: string;
  enabled: boolean;
  configured_at: string;
}

const COLUMNS = "id, stage_id, event_name, meta_event, enabled, configured_at";

function toRule(l: RowOfRule): MetaConversionRule | null {
  if (!isMetaEvent(l.meta_event)) return null;
  return {
    id: l.id,
    stageId: l.stage_id,
    eventName: l.event_name,
    metaEvent: l.meta_event,
    enabled: l.enabled,
    configuredAt: l.configured_at,
  };
}

export async function listMetaRules(
  admin: SupabaseClient,
  organizationId: string,
): Promise<MetaConversionRule[]> {
  const { data, error } = await admin
    .from("meta_ads_conversion_rules")
    .select(COLUMNS)
    .eq("organization_id", organizationId);
  if (error) throw new Error("Couldn't read the Meta conversion rules.");
  return ((data ?? []) as RowOfRule[])
    .map(toRule)
    .filter((r): r is MetaConversionRule => r !== null);
}

export async function readMetaStageRule(
  admin: SupabaseClient,
  organizationId: string,
  stageId: string,
): Promise<MetaConversionRule | null> {
  const { data, error } = await admin
    .from("meta_ads_conversion_rules")
    .select(COLUMNS)
    .eq("organization_id", organizationId)
    .eq("stage_id", stageId)
    .maybeSingle();
  if (error) throw new Error("Couldn't read the stage's conversion rule.");
  return data ? toRule(data as RowOfRule) : null;
}
