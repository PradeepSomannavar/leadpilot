"use server";

/**
 * Registra (ou apaga) o servidor MCP externo que os agentes vão poder usar — a
 * metade REGISTRÁVEL do #2147.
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
 * Endpoint (http/https) e chave. Vazio apaga; a conferência de segurança do
 * ENDEREÇO acontece logo abaixo, depois do gate — aqui só se impõe tamanho …
 */
const entradaSchema = z.object({
  endpoint: z.string().trim().max(500),
  chave: z.string().trim().max(500),
  /**
   * As ferramentas de ESCRITA liberadas (#4445), uma por linha (ou separadas
   * por vírgula).
   */
  escritasLiberadasConexao: z.string().max(4000).optional(),
});

export type RegistroDeServidorMcpInput = z.infer<typeof entradaSchema>;

export async function definirServidorMcpExterno(
  input: RegistroDeServidorMcpInput,
): Promise<ResultadoRegistroDeServidorMcp> {
  // 1) SESSÃO E PERMISSÃO ANTES DA FORMA (item 1) — ver o cabeçalho.
  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };

  // A barreira de sessão de suporte que toda action de escrita desta pasta
  // mostra no topo.
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };

  const regra = await regraPlatformAdmin(user);
  if (!regra.ok) {
    return { ok: false, error: regra.codigo === "forbidden" ? "forbidden_role" : regra.codigo };
  }
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };

  // 2) Só então a forma.
  const entrada = entradaSchema.safeParse(input);
  if (!entrada.success) return { ok: false, error: "validation_failed" };

  const endpoint = entrada.data.endpoint.trim();
  const chave = entrada.data.chave.trim();
  const apagando = endpoint === "" || chave === "";

  // 3) Anti-SSRF no CADASTRO (item 4). Endpoint vazio não passa por aqui: ele
  // é o contrato de apagar, não um endereço a chamar.
  if (!apagando) {
    try {
      conferirEndpointSeguro(endpoint);
    } catch {
      // `unsafe_url:*` (literal privado, IPv6 literal, http em produção, forma
      // inválida) vira recusa de formulário; o motivo técnico fica no erro.
      return { ok: false, error: "endpoint_inseguro" };
    }
  }

  // 3b) A LISTA DE ESCRITA, antes de tocar no banco (#4445): curinga é recusado
  // com código próprio.
  const conexaoDigitada = entrada.data.escritasLiberadasConexao;
  const listaConexao = conexaoDigitada === undefined ? null : separarNomesDigitados(conexaoDigitada);
  if ((listaConexao?.curingas.length ?? 0) > 0) {
    return { ok: false, error: "curinga_nao_aceito" };
  }

  const admin = createAdminClient();
  const { data: atual, error: erroLeitura } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (erroLeitura) return { ok: false, error: "erro_ao_gravar" };

  // `settings` é jsonb compartilhado: ler, mesclar SÓ o nosso bolso e gravar
  // preserva o que é dos outros — é a razão do merge em dois níveis.
  let settings = mesclarServidorMcpExterno(atual?.settings ?? {}, { endpoint, chave });
  if (listaConexao !== null) {
    // As OUTRAS conexões (servidores do agente) saem daqui como entraram: a
    // tela do servidor compartilhado não é dona da liberação delas.
    const atualLiberacao = lerEscritaLiberada(settings);
    settings = mesclarEscritaLiberada(settings, {
      conexoes: { ...atualLiberacao.conexoes, [CONEXAO_COMPARTILHADA]: listaConexao.nomes },
    });
  }
  const temRegistro = settings[BOLSO_MCP_EXTERNO] !== undefined;
  // A CHAVE nunca entra no jsonb: sai cifrada, ou zerada quando apagam.
  const colunas = temRegistro ? cifrarChaveMcpExterno(chave) : SEGREDO_APAGADO;

  const { error } = await admin
    .from("organizations")
    .update({ settings, ...colunas })
    // A LINHA da organização da sessão (item 2) — o filtro é parte do contrato,
    // não detalhe de implementação: sem ele um update sem where gravaria a
    // chave de todo mundo.
    .eq("id", org.orgId);
  if (error) return { ok: false, error: "erro_ao_gravar" };

  await audit({
    action: "org.mcp_externo_registrado",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: {
      // FORMA, nunca credencial: a CHAVE do ERP não entra na trilha, nem em
      // texto corrido, nem os últimos 4.
      endpoint: temRegistro ? hostDoEndpoint(endpoint) : null,
      registrado: temRegistro,
      chave_presente: temRegistro,
      // A lista de ESCRITA liberada (#4445): NOMES de ferramenta, nunca
      // argumento nem payload. Ausente = esta chamada não mexeu na lista.
      ...(listaConexao === null
        ? {}
        : { escritas_liberadas_conexao: listaConexao.nomes.slice(0, 50) }),
    },
  });

  revalidatePath("/app/settings", "layout");
  return { ok: true, chaveUltimos4: temRegistro ? chave.slice(-4) : null };
}
