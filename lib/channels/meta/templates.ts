import { createAdminClient } from "@/lib/supabase/admin";

import { templateOperations, type TemplateCredential } from "../templates-graph";
import type { ChannelTenantScope } from "../types";
import { resolveMetaCreds } from "./credentials";
import { graphBaseUrl } from "./graph-base";
import { metaWabaForNumber } from "./session";

type Scope = ChannelTenantScope & { sessionRef: string };

async function credential(scope: Scope): Promise<TemplateCredential> {
  const admin = createAdminClient();
  const c = await resolveMetaCreds(admin, {
    organizationId: scope.organizationId,
    phoneNumberId: scope.sessionRef,
  });
  if (!c) {
    throw new Error("meta_modelo_sem_credencial: the connection has no token to manage templates.");
  }
  const wabaId = await metaWabaForNumber(scope.organizationId, scope.sessionRef);
  if (!wabaId) {
    throw new Error("meta_modelo_sem_waba: the connection has no account (WABA) saved.");
  }
  return { wabaId, token: c.token };
}

export const metaCloudTemplateOps = templateOperations({
  base: () => graphBaseUrl(),
  credencial: credential,
  rotulo: "meta_template",
});
