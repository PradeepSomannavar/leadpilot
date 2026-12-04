import type { SupabaseClient } from "@supabase/supabase-js";
import type { ChannelConversionInput } from "@/lib/channels/types";

export const EVENTOS_DA_META = [
  { valor: "LeadSubmitted", rotulo: "Lead submitted" },
  { valor: "QualifiedLead", rotulo: "Qualified lead" },
  { valor: "InitiateCheckout", rotulo: "Checkout started (quote)" },
  { valor: "AddToCart", rotulo: "Added to cart" },
  { valor: "ViewContent", rotulo: "Viewed content" },
] as const;

export type EventoDaMeta = (typeof EVENTOS_DA_META)[number]["valor"];

export const VALORES_DE_EVENTO_DA_META = EVENTOS_DA_META.map((e) => e.valor) as [
  EventoDaMeta,
  ...EventoDaMeta[],
];

export const EVENTOS_DE_ETAPA_NO_CANAL = [
  "InitiateCheckout",
  "LeadSubmitted",
  "AddToCart",
  "QualifiedLead",
  "ViewContent",
] as const satisfies readonly (ChannelConversionInput["event"] & EventoDaMeta)[];

export function eventoDaEtapaTemSaida(
  metaEvent: string,
  connectionDirectConfigured: boolean,
): boolean {
  return (
    connectionDirectConfigured ||
    (EVENTOS_DE_ETAPA_NO_CANAL as readonly string[]).includes(metaEvent)
  );
}

export function ehEventoDaMeta(value: unknown): value is EventoDaMeta {
  return (
    typeof value === "string" && (VALORES_DE_EVENTO_DA_META as readonly string[]).includes(value)
  );
}

export function rotuloDoEventoDaMeta(valueLocal: string): string {
  return EVENTOS_DA_META.find((e) => e.valor === valueLocal)?.rotulo ?? valueLocal;
}

export function eventoRecomendadoParaMeta(
  nameOfStage: string,
  connectionDirectConfiguredLocal: boolean,
): EventoDaMeta | null {
  const name = nameOfStage.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (/orcament|propost|proposal|cotac/.test(name)) return "InitiateCheckout";
  if (/agend|consulta|visita|reuniao/.test(name)) return "LeadSubmitted";
  if (/qualific|qualified|interess|interest|diagnost|diagnos/.test(name)) {
    return eventoDaEtapaTemSaida("QualifiedLead", connectionDirectConfiguredLocal) ? "QualifiedLead" : null;
  }
  return null;
}

const DEFAULT_OF_EVENT_OF_STAGE_META = /^MetaEtapa:[0-9a-f-]{36}$/;

export function eventoDaEtapaMeta(stageId: string): `MetaEtapa:${string}` {
  return `MetaEtapa:${stageId}`;
}

export function ehEventoDeEtapaMeta(nameLocal: unknown): nameLocal is `MetaEtapa:${string}` {
  return typeof nameLocal === "string" && DEFAULT_OF_EVENT_OF_STAGE_META.test(nameLocal);
}

export interface RegraDeConversaoMeta {
  id: string;
  stageId: string;
  eventName: string;
  metaEvent: EventoDaMeta;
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

function toRule(l: RowOfRule): RegraDeConversaoMeta | null {
  if (!ehEventoDaMeta(l.meta_event)) return null;
  return {
    id: l.id,
    stageId: l.stage_id,
    eventName: l.event_name,
    metaEvent: l.meta_event,
    enabled: l.enabled,
    configuredAt: l.configured_at,
  };
}

export async function listarRegrasMeta(
  admin: SupabaseClient,
  organizationId: string,
): Promise<RegraDeConversaoMeta[]> {
  const { data, error } = await admin
    .from("meta_ads_conversion_rules")
    .select(COLUMNS)
    .eq("organization_id", organizationId);
  if (error) throw new Error("Couldn't read the Meta conversion rules.");
  return ((data ?? []) as RowOfRule[])
    .map(toRule)
    .filter((r): r is RegraDeConversaoMeta => r !== null);
}

export async function lerRegraMetaDaEtapa(
  admin: SupabaseClient,
  organizationId: string,
  stageId: string,
): Promise<RegraDeConversaoMeta | null> {
  const { data, error } = await admin
    .from("meta_ads_conversion_rules")
    .select(COLUMNS)
    .eq("organization_id", organizationId)
    .eq("stage_id", stageId)
    .maybeSingle();
  if (error) throw new Error("Couldn't read the stage's conversion rule.");
  return data ? toRule(data as RowOfRule) : null;
}
