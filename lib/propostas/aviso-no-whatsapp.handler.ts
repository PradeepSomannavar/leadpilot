// lib/propostas/aviso-no-whatsapp.handler.ts

import type { EventHandler, HandlerResult } from "@/lib/event-log/dispatcher";
import { audit } from "@/lib/audit";
import { criarPacingDoCanal } from "@/lib/agent-engine/pacing/ledger-supabase";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import { env } from "@/lib/env";
import { createSupabaseAvisoDb } from "@/lib/escalacao/aviso-ao-suporte";
import { criarTransporteDoAviso } from "@/lib/escalacao/aviso-ao-suporte.handler";
import { origemDoDreno } from "@/lib/event-log/origem-do-dreno";
import { createAdminClient } from "@/lib/supabase/admin";
import { EVENTO_PROPOSTA_PRONTA, aplicaAvisoDeProposta } from "./aviso-no-whatsapp";
import { resolverPadroesDaProposta } from "./padroes-da-organizacao";

export const AVISO_DE_PROPOSTA_HANDLER_KEY = "propostas-aviso-no-whatsapp.v1";

export const avisoDePropostaNoWhatsAppHandler: EventHandler = {
  key: AVISO_DE_PROPOSTA_HANDLER_KEY,
  naOrgParada: "pula",
  events: [EVENTO_PROPOSTA_PRONTA],
  async handle(row): Promise<HandlerResult> {
    try {
      const admin = createAdminClient();
      const ofCase = createSupabaseAvisoDb(admin);
      const outcome = await aplicaAvisoDeProposta(
        {
          db: {
            async preferencia(orgId) {
              const { data } = await admin.from("organizations").select("settings").eq("id", orgId).maybeSingle();
              return resolverPadroesDaProposta((data as { settings?: unknown } | null)?.settings).avisarNoWhatsApp;
            },
            carregaConfig: (orgId) => ofCase.carregaConfig(orgId),


            carregaMundoDoAviso: ofCase.carregaMundoDoAviso,
            async carregaProposta(orgId, proposalId) {
              const { data } = await admin
                .from("crm_proposals")
                .select("titulo, status, contact_id, conversation_id")
                .eq("organization_id", orgId)
                .eq("id", proposalId)
                .maybeSingle();
              return (
                (data as {
                  titulo: string | null;
                  status: string;
                  contact_id: string | null;
                  conversation_id: string | null;
                } | null) ?? null
              );
            },
            async avisoAberto(orgId, proposalId) {
              const { data } = await admin
                .from("agent_inbox_items")
                .select("id")
                .eq("organization_id", orgId)
                .eq("kind", "proposta_pronta_para_revisao")
                .eq("ref_id", proposalId)
                .eq("status", "open")
                .maybeSingle();
              return data !== null;
            },
            async nomeDoContato(orgId, contactId) {
              const { data } = await admin
                .from("contacts")
                .select("name, display_name")
                .eq("organization_id", orgId)
                .eq("id", contactId)
                .maybeSingle();
              return nomeDoContato(data as { name: string | null; display_name: string | null } | null);
            },
            carregaCanal: (orgId, channelId) => ofCase.carregaCanal(orgId, channelId),
            destinoEhDaPropriaOrganizacao: (orgId, phone) => ofCase.destinoEhDaPropriaOrganizacao(orgId, phone),
            registraJidDoAviso: (orgId, jid) => ofCase.registraJidDoAviso(orgId, jid),
            marcaDaOrganizacao: (orgId) => ofCase.marcaDaOrganizacao(orgId),
          },
          transporte: await criarTransporteDoAviso(admin),
          pacing: await criarPacingDoCanal(admin),
          clock: () => new Date(),
          urlPublica: env.NEXT_PUBLIC_APP_URL,
          origemDoDreno,
          audita: (entry) => {
            void audit({
              action: entry.action,
              organizationId: entry.organizationId,
              resourceType: "crm_proposals",
              resourceId: entry.propostaId,
              bypassedRls: true,
              metadata: entry.metadata,
            });
          },
        },
        row,
      );
      return {
        consumer_key: AVISO_DE_PROPOSTA_HANDLER_KEY,
        status: outcome.status,
        ...(outcome.retry_at ? { retry_at: outcome.retry_at } : {}),
        detail: outcome.detail,
      };
    } catch (err) {
      return { consumer_key: AVISO_DE_PROPOSTA_HANDLER_KEY, status: "error", detail: err instanceof Error ? err.message : String(err) };
    }
  },
};
