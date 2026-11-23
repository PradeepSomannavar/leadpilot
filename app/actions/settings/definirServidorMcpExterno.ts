"use server";

/**
 * Registers (or deletes) the external MCP server the agents can use — the
 * REGISTRABLE half of #2147.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { regraPlatformAdmin } from "@/lib/extensions/http";
import { supportWriteError } from "@/lib/impersonate/support";
import { BOLSO_MCP_EXTERNO, conferirEndpointSeguro, hostDoEndpoint, mesclarServidorMcpExterno } from "@/lib/mcp/servidor-externo/registro";
import {
  CONEXAO_COMPARTILHADA,
  lerEscritaLiberada,
  mesclarEscritaLiberada,
  separarNomesDigitados,
} from "@/lib/mcp/servidor-externo/escrita-liberada";
import { SEGREDO_APAGADO, cifrarChaveMcpExterno } from "@/lib/mcp/servidor-externo/segredo";
import { createAdminClient } from "@/lib/supabase/admin";

export type ResultadoRegistroDeServidorMcp =
  | { ok: true; chaveUltimos4: string | null }
  | {
      ok: false;
      error:
        | "validation_failed"
        | "unauthenticated"
        | "forbidden_tenant"
        | "forbidden_role"
        | "mfa_required"
        | "upstream_unavailable"
        | "endpoint_inseguro"
        | "curinga_nao_aceito"
        | "erro_ao_gravar";
    };

/**
 * Endpoint (http/https) and key. Empty deletes; the ADDRESS security check
 * happens below, after the gate — here only size is enforced …
 */
const entradaSchema = z.object({
  endpoint: z.string().trim().max(500),
  chave: z.string().trim().max(500),
  /**
   * The allowlisted WRITE tools (#4445), one per line (or comma-separated).
   */
  escritasLiberadasConexao: z.string().max(4000).optional(),
});

export type RegistroDeServidorMcpInput = z.infer<typeof entradaSchema>;

export async function definirServidorMcpExterno(
  input: RegistroDeServidorMcpInput,
): Promise<ResultadoRegistroDeServidorMcp> {
  // 1) SESSION AND PERMISSION BEFORE SHAPE (item 1) — see the header.
  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };

  // The support-session barrier every write action in this folder
  // shows at the top.
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };

  const rule = await regraPlatformAdmin(user);
  if (!rule.ok) {
    return { ok: false, error: rule.codigo === "forbidden" ? "forbidden_role" : rule.codigo };
  }
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };

  // 2) Only then the shape.
  const entrada = entradaSchema.safeParse(input);
  if (!entrada.success) return { ok: false, error: "validation_failed" };

  const endpoint = entrada.data.endpoint.trim();
  const key = entrada.data.chave.trim();
  const deleting = endpoint === "" || key === "";

  // 3) Anti-SSRF on REGISTRATION (item 4). An empty endpoint does not come through here:
  // it is the delete contract, not an address to call.
  if (!deleting) {
    try {
      conferirEndpointSeguro(endpoint);
    } catch {
      // `unsafe_url:*` (private literal, IPv6 literal, http in production, invalid
      // shape) becomes a form rejection; the technical reason stays in the error.
      return { ok: false, error: "endpoint_inseguro" };
    }
  }

  // 3b) The WRITE LIST, before touching the database (#4445): a wildcard is rejected
  // with its own code.
  const typedConnection = entrada.data.escritasLiberadasConexao;
  const connectionList = typedConnection === undefined ? null : separarNomesDigitados(typedConnection);
  if ((connectionList?.curingas.length ?? 0) > 0) {
    return { ok: false, error: "curinga_nao_aceito" };
  }

  const admin = createAdminClient();
  const { data: current, error: readError } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (readError) return { ok: false, error: "erro_ao_gravar" };

  // `settings` is shared jsonb: read, merge ONLY our pocket, and write back
  // preserves other features' data — hence the two-level merge.
  let settings = mesclarServidorMcpExterno(current?.settings ?? {}, { endpoint, chave: key });
  if (connectionList !== null) {
    // The OTHER connections (agent servers) leave here as they arrived: the shared
    // server screen does not own their allowlist.
    const currentAllowlist = lerEscritaLiberada(settings);
    settings = mesclarEscritaLiberada(settings, {
      conexoes: { ...currentAllowlist.conexoes, [CONEXAO_COMPARTILHADA]: connectionList.nomes },
    });
  }
  const hasRecord = settings[BOLSO_MCP_EXTERNO] !== undefined;
  // The KEY never enters the jsonb: it leaves encrypted, or cleared when deleting.
  const columns = hasRecord ? cifrarChaveMcpExterno(key) : SEGREDO_APAGADO;

  const { error } = await admin
    .from("organizations")
    .update({ settings, ...columns })
    // The session organization's ROW (item 2) — the filter is part of the contract,
    // not an implementation detail: without it an update with no where clause would write
    // everyone's key.
    .eq("id", org.orgId);
  if (error) return { ok: false, error: "erro_ao_gravar" };

  await audit({
    action: "org.mcp_externo_registrado",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: {
      // SHAPE, never credential: the ERP KEY does not enter the trail, neither in
      // prose nor the last 4 characters.
      endpoint: hasRecord ? hostDoEndpoint(endpoint) : null,
      registrado: hasRecord,
      chave_presente: hasRecord,
      // The allowlisted WRITE list (#4445): tool NAMES, never
      // arguments or payloads. Absent = this call did not touch the list.
      ...(connectionList === null
        ? {}
        : { escritas_liberadas_conexao: connectionList.nomes.slice(0, 50) }),
    },
  });

  revalidatePath("/app/settings", "layout");
  return { ok: true, chaveUltimos4: hasRecord ? key.slice(-4) : null };
}
