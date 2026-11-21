/**
 * Gestão das definições aprovadas pelo parceiro Graph-compatível — listar,
 * criar, editar e apagar.
 */
import { createAdminClient } from "@/lib/supabase/admin";

import { operacoesDeModelos, type CredencialDosModelos } from "../templates-graph";
import type { ChannelTemplate, ChannelTemplateDraft, ChannelTenantScope } from "../types";
import { graphPartnerGraphBase, resolveGraphPartnerCreds } from "./credentials";

type Escopo = ChannelTenantScope & { sessionRef: string };

/** Organização + número: as duas pontas que identificam a sessão (issue #236). */
async function credencial(escopo: Escopo): Promise<CredencialDosModelos> {
  const c = await resolveGraphPartnerCreds(createAdminClient(), {
    organizationId: escopo.organizationId,
    phoneNumberId: escopo.sessionRef,
  });
  if (!c) throw new Error("graph_partner_not_configured: no token for this connection.");
  if (!c.wabaId) throw new Error("graph_partner_sem_waba: the connection has no account (WABA).");
  return { wabaId: c.wabaId, token: c.token };
}

export const graphPartnerTemplateOps = operacoesDeModelos({
  base: graphPartnerGraphBase,
  credencial,
  rotulo: "graph_partner_template",
});

export type { ChannelTemplate, ChannelTemplateDraft };
