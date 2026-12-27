import { createHash, randomBytes } from "node:crypto";

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

export async function rotateIntegrationApiKey(input: {
  organizationId: string;
  createdBy: string;
  integrationScope: string;
  name: string;
  requestId?: string;
}): Promise<string> {
  const admin = createAdminClient();

  const { data: previous, error: errorOfSearch } = await admin
    .from("api_tokens")
    .select("id")
    .eq("organization_id", input.organizationId)
    .is("revoked_at", null)
    .contains("scopes", JSON.stringify([input.integrationScope]));

  if (errorOfSearch) {
    throw new Error(`rotateIntegrationApiKey: looking up the previous key failed: ${errorOfSearch.message}`);
  }

  if (previous && previous.length > 0) {
    const ids = previous.map((t) => t.id);
    const { data: revokedItems, error: errorOfRevocation } = await admin
      .from("api_tokens")
      .update({ revoked_at: new Date().toISOString(), revoked_by: input.createdBy })
      .eq("organization_id", input.organizationId)
      .in("id", ids)
      .is("revoked_at", null)
      .select("id");

    if (errorOfRevocation) {
      throw new Error(
        `rotateIntegrationApiKey: revoking the previous key failed: ${errorOfRevocation.message}`,
      );
    }

    for (const row of revokedItems ?? []) {
      void audit({
        action: "token.revoked",
        actorUserId: null,
        organizationId: input.organizationId,
        resourceType: "api_token",
        resourceId: row.id,
        requestId: input.requestId,
        bypassedRls: true,
        metadata: {
          reason: "provisioning_replay",
          integration: input.integrationScope,
          owner_user_id: input.createdBy,
        },
      });
    }
  }

  const prefix = `dsk_${randomBytes(4).toString("hex")}`;
  const secret = randomBytes(32).toString("base64url");
  const plaintext = `${prefix}_${secret}`;
  const tokenHash = createHash("sha256").update(plaintext).digest();
  const scopes = ["mcp:read", "mcp:write", "role:agent", input.integrationScope];

  const { data: created, error } = await admin
    .from("api_tokens")
    .insert({
      organization_id: input.organizationId,
      created_by: input.createdBy,
      name: input.name,
      prefix,
      token_hash: `\\x${tokenHash.toString("hex")}`,
      scopes,
    })
    .select("id")
    .single();

  if (error || !created) {
    throw new Error(`rotateIntegrationApiKey: insert falhou: ${error?.message}`);
  }

  void audit({
    action: "token.created",
    actorUserId: null,
    organizationId: input.organizationId,
    resourceType: "api_token",
    resourceId: created.id,
    requestId: input.requestId,
    bypassedRls: true,
    metadata: { name: input.name, prefix, scopes, owner_user_id: input.createdBy },
  });

  return plaintext;
}
