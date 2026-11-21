import { createHash, randomBytes } from "node:crypto";

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Emite (ou reemite) a API key `dsk_...` de uma organização para uma
 * integração externa — mesmo formato/hash de …
 */
export async function rotateIntegrationApiKey(input: {
  organizationId: string;
  createdBy: string;
  /** Escopo que marca a origem, ex.: `integration:clinicfx`. Também filtra revogação. */
  integrationScope: string;
  /** Nome da chave na tela de chaves de API da organização. */
  name: string;
  requestId?: string;
}): Promise<string> {
  const admin = createAdminClient();

  // `scopes` é jsonb (baseline.sql:1266), e o `.contains` do postgrest-js
  // serializa ARRAY como `cs.{a,b}` — literal de array do Postgres, que o `@>` …
  const { data: previous, error: erroDaBusca } = await admin
    .from("api_tokens")
    .select("id")
    .eq("organization_id", input.organizationId)
    .is("revoked_at", null)
    .contains("scopes", JSON.stringify([input.integrationScope]));

  // Falha FECHADA: não dá para emitir chave nova prometendo que a anterior
  // deixou de valer sem saber se existe anterior. O chamador responde 500.
  if (erroDaBusca) {
    throw new Error(`rotateIntegrationApiKey: looking up the previous key failed: ${erroDaBusca.message}`);
  }

  if (previous && previous.length > 0) {
    const ids = previous.map((t) => t.id);
    // `.is("revoked_at", null)` no UPDATE: entre a leitura e a escrita alguém
    // pode ter revogado, e auditar de novo afirmaria um efeito que não houve. …
    const { data: revogadas, error: erroDaRevogacao } = await admin
      .from("api_tokens")
      .update({ revoked_at: new Date().toISOString(), revoked_by: input.createdBy })
      .eq("organization_id", input.organizationId)
      .in("id", ids)
      .is("revoked_at", null)
      .select("id");

    if (erroDaRevogacao) {
      throw new Error(
        `rotateIntegrationApiKey: revoking the previous key failed: ${erroDaRevogacao.message}`,
      );
    }

    for (const linha of revogadas ?? []) {
      void audit({
        action: "token.revoked",
        actorUserId: null,
        organizationId: input.organizationId,
        resourceType: "api_token",
        resourceId: linha.id,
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
  // Sem `actor:ai_agent` DE PROPÓSITO — ver "a AUSÊNCIA é a decisão" no
  // cabeçalho. É a ausência que faz `deriveActor` devolver `api_token`.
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

  // O ator é a MÁQUINA, não o dono da organização: quem chamou é um sistema de
  // fora, e `createdBy` é só a conta que a linha do banco exige.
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
