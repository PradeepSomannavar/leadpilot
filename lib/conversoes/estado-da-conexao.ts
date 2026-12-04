import type { SupabaseClient } from "@supabase/supabase-js";

import type { PlataformaDeAnuncio } from "@/lib/plataformas-de-anuncio/types";
import { EVENTOS_DE_ETAPA_NO_CANAL, rotuloDoEventoDaMeta } from "./regras-meta";

export interface EstadoDaConexao {
  conectada: boolean;
  datasetId: string | null;
  temToken: boolean;
  habilitada: boolean;
  testEventCode: string | null;
}

export interface PendenciaDeEnvio {
  plataforma: string;
  leadId: string;
  evento: string;
  status: string;
  motivo: string | null;
  detalhe: string | null;
  valorCentavos: number | null;
  tentadoEm: string;
  tituloDoLead: string | null;
}

export async function lerEstadoDaConexao(
  admin: SupabaseClient,
  organizationId: string,
  platformLocal: PlataformaDeAnuncio = "meta_ads",
): Promise<EstadoDaConexao> {
  const { data } = await admin
    .from("ad_platform_connections")
    .select("dataset_id, test_event_code, enabled, access_token_encrypted")
    .eq("organization_id", organizationId)
    .eq("platform", platformLocal)
    .maybeSingle();

  const row = data as {
    dataset_id: string | null;
    test_event_code: string | null;
    enabled: boolean;
    access_token_encrypted: string | null;
  } | null;

  return {
    conectada: Boolean(row),
    datasetId: row?.dataset_id ?? null,
    temToken: Boolean(row?.access_token_encrypted),
    habilitada: row?.enabled ?? false,
    testEventCode: row?.test_event_code ?? null,
  };
}

export async function lerPendencias(
  admin: SupabaseClient,
  organizationId: string,
  limitLocal = 20,
): Promise<PendenciaDeEnvio[]> {
  const { data } = await admin
    .from("ad_conversion_dispatches")
    .select(
      "lead_id, event_name, platform, status, reason, detail, value_cents, attempted_at, crm_leads(title)",
    )
    .eq("organization_id", organizationId)
    .neq("status", "sent")
    .order("attempted_at", { ascending: false })
    .limit(limitLocal);

  return ((data ?? []) as unknown[]).map((rowLocal) => {
    const l = rowLocal as {
      lead_id: string;
      event_name: string;
      platform: string;
      status: string;
      reason: string | null;
      detail: string | null;
      value_cents: number | null;
      attempted_at: string;
      crm_leads: { title: string | null } | { title: string | null }[] | null;
    };
    const lead = Array.isArray(l.crm_leads) ? l.crm_leads[0] : l.crm_leads;
    return {
      leadId: l.lead_id,
      evento: l.event_name ?? "Purchase",
      plataforma: l.platform,
      status: l.status,
      motivo: l.reason,
      detalhe: l.detail,
      valorCentavos: l.value_cents,
      tentadoEm: l.attempted_at,
      tituloDoLead: lead?.title ?? null,
    };
  });
}

export async function contaEnviadas(
  admin: SupabaseClient,
  organizationId: string,
): Promise<number> {
  const { count } = await admin
    .from("ad_conversion_dispatches")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("status", "sent");
  return count ?? 0;
}

const FORWARDED_CHANNEL_EVENTS = EVENTOS_DE_ETAPA_NO_CANAL.map(
  (e) => `"${rotuloDoEventoDaMeta(e)}"`,
)
  .join(", ")
  .replace(/, ([^,]*)$/, " ou $1");

export const MOTIVO_LEGIVEL: Record<string, string> = {
  aguardando_processamento:
    "The platform received the submission. The confirmation will be checked automatically.",
  processamento_demorado:
    "The platform didn't finish within 24 hours. Check the manager and use the button to verify again.",
  reprocessamento_solicitado: "Reprocessing scheduled. Track the result on this screen.",
  nova_tentativa_agendada: "Temporary failure. A new attempt was scheduled automatically.",
  evento_de_teste:
    "Event received in test mode. Turn off test mode before reporting real conversions.",
  sem_valor:
    "The sale closed with no value filled in. Meta requires a value and currency on a purchase — fill in the deal value and use the reprocess button. In Google, you can also choose to send the sale without a value in \"Deal value\".",
  sem_conexao:
    "No ad account connected in this organization. Fill in the form above.",
  evento_fora_do_canal: `This stage event doesn't go out through the conversation's channel. For this stage, choose ${FORWARDED_CHANNEL_EVENTS}, or set up the direct Meta connection in the form above.`,
  conexao_desabilitada: "The connection exists but is turned off. Turn on sending in the form above.",
  credencial_incompleta:
    "The destination identifier or the token is missing. Complete the form above.",
  cifra_indisponivel:
    "This installation is missing the master encryption key — whoever installed the system needs to set it up. Reconnecting through the screen won't fix it.",
  plataforma_sem_transporte:
    "The lead came from a platform we don't know how to report conversions to yet.",
  recusado_pela_plataforma: "The platform refused the sending. The detail next to it is its response.",
};
