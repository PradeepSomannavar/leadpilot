import type { SupabaseClient } from "@supabase/supabase-js";

export const CATEGORIAS_DE_CONVERSAO = [
  { valor: "DEFAULT", rotulo: "Default" },
  { valor: "CONTACT", rotulo: "Contact (conversation, call, email)" },
  { valor: "SUBMIT_LEAD_FORM", rotulo: "Lead form submission" },
  { valor: "IMPORTED_LEAD", rotulo: "Imported lead" },
  { valor: "QUALIFIED_LEAD", rotulo: "Qualified lead" },
  { valor: "CONVERTED_LEAD", rotulo: "Converted lead" },
  { valor: "REQUEST_QUOTE", rotulo: "Quote request" },
  { valor: "BOOK_APPOINTMENT", rotulo: "Appointment" },
  { valor: "PURCHASE", rotulo: "Purchase" },
  { valor: "SIGNUP", rotulo: "Sign-up" },
  { valor: "SUBSCRIBE_PAID", rotulo: "Paid subscription" },
  { valor: "BEGIN_CHECKOUT", rotulo: "Checkout started" },
  { valor: "ADD_TO_CART", rotulo: "Added to cart" },
  { valor: "PHONE_CALL_LEAD", rotulo: "Lead by call" },
  { valor: "STORE_VISIT", rotulo: "Store visit" },
  { valor: "STORE_SALE", rotulo: "In-store sale" },
  { valor: "PAGE_VIEW", rotulo: "Page view" },
  { valor: "DOWNLOAD", rotulo: "Download" },
  { valor: "GET_DIRECTIONS", rotulo: "Directions request" },
  { valor: "OUTBOUND_CLICK", rotulo: "Outbound click" },
  { valor: "ENGAGEMENT", rotulo: "Engagement" },
] as const;

export type CategoriaDeConversao = (typeof CATEGORIAS_DE_CONVERSAO)[number]["valor"];

export const VALORES_DE_CATEGORIA = CATEGORIAS_DE_CONVERSAO.map((c) => c.valor) as [
  CategoriaDeConversao,
  ...CategoriaDeConversao[],
];

export const CANAIS_DE_ENTRADA = [
  { valor: "todos", rotulo: "All channels" },
  { valor: "whatsapp", rotulo: "WhatsApp only" },
  { valor: "outros", rotulo: "Outside WhatsApp only" },
] as const;

export type CanalDeEntrada = (typeof CANAIS_DE_ENTRADA)[number]["valor"];

export const MODOS_DE_VALOR_DA_VENDA = ["obrigatorio", "quando_houver", "nunca"] as const;
export type ModoDeValorDaVenda = (typeof MODOS_DE_VALOR_DA_VENDA)[number];

export const EVENTO_DE_QUALIFICACAO_LEGADO = "QualifiedLead";

const DEFAULT_OF_EVENT_OF_STAGE = /^Etapa:[0-9a-f-]{36}$/;

export function eventoDaEtapa(stageId: string): `Etapa:${string}` {
  return `Etapa:${stageId}`;
}

export function ehEventoDeEtapa(name: unknown): name is string {
  return (
    typeof name === "string" &&
    (name === EVENTO_DE_QUALIFICACAO_LEGADO || DEFAULT_OF_EVENT_OF_STAGE.test(name))
  );
}

export interface RegraDeConversaoGoogle {
  id: string;
  stageId: string;
  eventName: string;
  label: string;
  googleActionId: string;
  category: CategoriaDeConversao;
  includedInConversions: boolean;
  channel: CanalDeEntrada;
  enabled: boolean;
  configuredAt: string;
}

interface RowOfRule {
  id: string;
  stage_id: string;
  event_name: string;
  label: string;
  google_action_id: string;
  category: string;
  included_in_conversions: boolean;
  channel: string;
  enabled: boolean;
  configured_at: string;
}

const COLUMNS =
  "id, stage_id, event_name, label, google_action_id, category, included_in_conversions, channel, enabled, configured_at";

function toRule(l: RowOfRule): RegraDeConversaoGoogle {
  return {
    id: l.id,
    stageId: l.stage_id,
    eventName: l.event_name,
    label: l.label,
    googleActionId: l.google_action_id,
    category: (VALORES_DE_CATEGORIA as readonly string[]).includes(l.category)
      ? (l.category as CategoriaDeConversao)
      : "DEFAULT",
    includedInConversions: l.included_in_conversions,
    channel: CANAIS_DE_ENTRADA.some((c) => c.valor === l.channel)
      ? (l.channel as CanalDeEntrada)
      : "todos",
    enabled: l.enabled,
    configuredAt: l.configured_at,
  };
}

export async function listarRegrasGoogle(
  admin: SupabaseClient,
  organizationId: string,
): Promise<RegraDeConversaoGoogle[]> {
  const { data, error } = await admin
    .from("google_ads_conversion_rules")
    .select(COLUMNS)
    .eq("organization_id", organizationId);
  if (error) throw new Error("Couldn't read the Google conversion rules.");
  return ((data ?? []) as RowOfRule[]).map(toRule);
}

export async function lerRegraDaEtapa(
  admin: SupabaseClient,
  organizationId: string,
  stageId: string,
): Promise<RegraDeConversaoGoogle | null> {
  const { data, error } = await admin
    .from("google_ads_conversion_rules")
    .select(COLUMNS)
    .eq("organization_id", organizationId)
    .eq("stage_id", stageId)
    .maybeSingle();
  if (error) throw new Error("Couldn't read the stage's conversion rule.");
  return data ? toRule(data as RowOfRule) : null;
}

export async function canalDoLead(
  admin: SupabaseClient,
  organizationId: string,
  leadId: string,
): Promise<"whatsapp" | "outros"> {
  const { data, error } = await admin
    .from("crm_lead_links")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("lead_id", leadId)
    .eq("target_kind", "conversation")
    .limit(1);
  if (error) throw new Error("Couldn't read the deal's entry channel.");
  return (data ?? []).length > 0 ? "whatsapp" : "outros";
}

export function canalAtende(rule: CanalDeEntrada, ofLead: "whatsapp" | "outros"): boolean {
  return rule === "todos" || rule === ofLead;
}
