import { createAdminClient } from "@/lib/supabase/admin";

import { operacoesDeModelos, type CredencialDosModelos } from "../templates-graph";
import type { ChannelTemplate, ChannelTemplateDraft, ChannelTenantScope } from "../types";
import { graphPartnerGraphBase, resolveGraphPartnerCreds } from "./credentials";

type Scope = ChannelTenantScope & { sessionRef: string };

async function credential(scope: Scope): Promise<CredencialDosModelos> {
  const c = await resolveGraphPartnerCreds(createAdminClient(), {
    organizationId: scope.organizationId,
    phoneNumberId: scope.sessionRef,
  });
  if (!c) throw new Error("graph_partner_not_configured: no token for this connection.");
  if (!c.wabaId) throw new Error("graph_partner_sem_waba: the connection has no account (WABA).");
  return { wabaId: c.wabaId, token: c.token };
}

export const graphPartnerTemplateOps = operacoesDeModelos({
  base: graphPartnerGraphBase,
  credencial: credential,
  rotulo: "graph_partner_template",
});

export type { ChannelTemplate, ChannelTemplateDraft };
