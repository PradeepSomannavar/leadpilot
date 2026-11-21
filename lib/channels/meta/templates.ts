/**
 * Gestão das definições aprovadas no canal OFICIAL DIRETO — listar, criar,
 * editar e apagar pela tela (#3635 fatia 1).
 */
import { createAdminClient } from "@/lib/supabase/admin";

import { operacoesDeModelos, type CredencialDosModelos } from "../templates-graph";
import type { ChannelTenantScope } from "../types";
import { resolveMetaCreds } from "./credentials";
import { graphBaseUrl } from "./graph-base";
import { metaWabaDoNumero } from "./session";

type Escopo = ChannelTenantScope & { sessionRef: string };

/** Organização + `sessionRef` (o `phone_number_id` deste canal) → conta e token. */
async function credencial(escopo: Escopo): Promise<CredencialDosModelos> {
  const admin = createAdminClient();
  const c = await resolveMetaCreds(admin, {
    organizationId: escopo.organizationId,
    phoneNumberId: escopo.sessionRef,
  });
  if (!c) {
    throw new Error("meta_modelo_sem_credencial: the connection has no token to manage templates.");
  }
  const wabaId = await metaWabaDoNumero(escopo.organizationId, escopo.sessionRef);
  if (!wabaId) {
    throw new Error("meta_modelo_sem_waba: the connection has no account (WABA) saved.");
  }
  return { wabaId, token: c.token };
}

export const metaCloudTemplateOps = operacoesDeModelos({
  // A base da Graph DESTA instalação, com a versão — o mesmo `graphBaseUrl()` que
  // `send`, `checkHealth` e o sync de modelos usam (#817).
  base: () => graphBaseUrl(),
  credencial,
  rotulo: "meta_template",
});
