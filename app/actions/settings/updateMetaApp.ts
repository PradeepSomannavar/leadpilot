"use server";

import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { z } from "zod";

import { invalidarAppDaMeta } from "@/lib/channels/meta/app";
import { audit } from "@/lib/audit";
import { respostaParaOperador } from "@/lib/erros/para-operador";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { logger } from "@/lib/logger";
import { escritaDeAdminOuRecusa } from "@/lib/auth/escritaDeAdminOuRecusa";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";

export type UpdateMetaAppResult =
  /** `verifyToken` SÓ vem quando o token acabou de ser gerado — é a única vez que ele sai do servidor. */
  | { ok: true; verifyToken?: string }
  | { ok: false; error: string; details?: unknown };

/**
 * O app da Meta DESTA INSTALAÇÃO: App Secret gravado pelo dono, verify token
 * gerado pelo SERVIDOR.
 */
const entradaSchema = z.object({
  /**
   * OPCIONAL de propósito: permite salvar de novo sem redigitar o segredo, que a
   * tela nunca mostra de volta.
   */
  app_secret: z.string().trim().min(16).max(300).optional(),
});

export type MetaAppInput = z.infer<typeof entradaSchema>;

function texto(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** O verify token novo: aleatório forte, e seguro para colar em query string. */
function gerarVerifyToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Grava o que foi pedido e devolve o verify token quando ele NASEU agora. */
async function gravar(
  authUser: { id: string },
  valores: Record<string, unknown>,
  acao: "platform_meta_app.updated" | "platform_meta_app.verify_token_rotated",
  metadata: Record<string, unknown>,
): Promise<UpdateMetaAppResult> {
  const admin = createAdminClient();
  const { error } = await admin
    .from("platform_meta_app")
    // `upsert` e não `update`: a linha não existe numa instalação que nunca
    // configurou o app, e um `update` casaria zero linhas devolvendo SUCESSO — a
    // tela diria "salvo" e nada seria gravado. É o modo de falha que a issue #144
    // mediu em `organizations`, e a defesa é não escrever a query que o permite.
    .upsert({ id: 1, ...valores }, { onConflict: "id" });
  // #3747: mesma régua da irmã `updateGoogleOAuth` — a tela recebe a frase do
  // operador e o cru fica no log.
  if (error) {
    return respostaParaOperador(error, {
      contexto: "[meta.app] failed to save the installation app",
    });
  }

  // No MESMO processo que renderiza (na VPS há um processo de app só), então a
  // credencial nova vale na próxima entrega sem esperar o TTL de 30s.
  invalidarAppDaMeta();

  const cabecalhos = await headers();
  await audit({
    action: acao,
    actorUserId: authUser.id,
    // Sem `organizationId`: a credencial da instalação não pertence a tenant
    // nenhum, e carimbar a organização ativa faria a trilha sugerir que a mudança …
    resourceType: "platform_meta_app",
    // `null`, e NÃO `"1"`: `api_audit_log.resource_id` é `uuid`, e a chave natural
    // do singleton faria o INSERT do audit estourar com 22P02.
    resourceId: null,
    requestId: cabecalhos.get("x-request-id") ?? undefined,
    ip: ipDoCliente(cabecalhos) ?? undefined,
    userAgent: cabecalhos.get("user-agent") ?? undefined,
    actingAsPlatformAdmin: true,
    // O QUE mudou, jamais o valor — nem o verify token recém-gerado.
    metadata,
  });

  return { ok: true };
}

/** O que já está gravado — SE existe, nunca QUAL. (A leitura é das colunas cifradas.) */
async function oQueEstaGravado(): Promise<
  { ok: true; temSegredo: boolean; temToken: boolean } | { ok: false; recusa: UpdateMetaAppResult }
> {
  const { data, error } = await createAdminClient()
    .from("platform_meta_app")
    .select("app_secret_encrypted, verify_token_encrypted")
    .eq("id", 1)
    .maybeSingle();
  if (error) {
    logger.warn("[meta.app] não deu para ler o que está gravado; nada foi alterado", { codigo: error.code });
    return { ok: false, recusa: { ok: false, error: "leitura_do_app_falhou", details: { codigo: error.code } } };
  }
  const linha = data as { app_secret_encrypted?: string | null; verify_token_encrypted?: string | null } | null;
  return {
    ok: true,
    temSegredo: texto(linha?.app_secret_encrypted) !== "",
    temToken: texto(linha?.verify_token_encrypted) !== "",
  };
}

/** Sem chave secreta — nem gravada, nem chegando agora — não se gera token. */
const SEM_SEGREDO: UpdateMetaAppResult = { ok: false, error: "app_secret_obrigatorio" };

/** Salva o App Secret e, na PRIMEIRA vez, gera o verify token. */
export async function updateMetaApp(input: MetaAppInput): Promise<UpdateMetaAppResult> {
  const escrita = await escritaDeAdminOuRecusa();
  if (!escrita.ok) return escrita;
  const { user: authUser } = escrita.ctx;

  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "invalid_input", details: parsed.error.flatten() };
  }

  const gravado = await oQueEstaGravado();
  if (!gravado.ok) return gravado.recusa;
  const { temSegredo, temToken: jaTemToken } = gravado;
  const segredoNovo = parsed.data.app_secret;

  if (!segredoNovo && !temSegredo) return SEM_SEGREDO;

  if (!segredoNovo && jaTemToken) {
    // Nada a fazer, e dizer isso é melhor que gravar uma trilha de "atualizou"
    // que não atualizou nada.
    return { ok: false, error: "nada_para_salvar" };
  }

  const valores: Record<string, unknown> = { updated_by: authUser.id };
  const campos: string[] = [];

  if (segredoNovo) {
    const cifrado = await encryptWebhookSecret(createAdminClient(), segredoNovo);
    if (!cifrado) {
      return {
        ok: false,
        error:
          "encryption unavailable in this installation (GUC app.nuvemshop_oauth_key missing) — the secret was not saved",
      };
    }
    valores.app_secret_encrypted = cifrado;
    campos.push("app_secret_encrypted");
  }

  let verifyToken: string | undefined;
  if (!jaTemToken) {
    verifyToken = gerarVerifyToken();
    const cifrado = await encryptWebhookSecret(createAdminClient(), verifyToken);
    if (!cifrado) {
      return {
        ok: false,
        error:
          "encryption unavailable in this installation (GUC app.nuvemshop_oauth_key missing) — the verify token was not saved",
      };
    }
    valores.verify_token_encrypted = cifrado;
    valores.verify_token_created_at = new Date().toISOString();
    campos.push("verify_token_encrypted");
  }

  const r = await gravar(authUser, valores, "platform_meta_app.updated", {
    campos,
    segredo_trocado: Boolean(segredoNovo),
    verify_token_gerado: Boolean(verifyToken),
  });
  if (!r.ok) return r;

  return verifyToken ? { ok: true, verifyToken } : { ok: true };
}

/** Gera um verify token NOVO, substituindo o que estava gravado. */
export async function rotacionarVerifyTokenDaMeta(): Promise<UpdateMetaAppResult> {
  const escrita = await escritaDeAdminOuRecusa();
  if (!escrita.ok) return escrita;
  const { user: authUser } = escrita.ctx;

  const gravado = await oQueEstaGravado();
  if (!gravado.ok) return gravado.recusa;
  if (!gravado.temSegredo) return SEM_SEGREDO;

  const verifyToken = gerarVerifyToken();
  const cifrado = await encryptWebhookSecret(createAdminClient(), verifyToken);
  if (!cifrado) {
    return {
      ok: false,
      error:
        "encryption unavailable in this installation (GUC app.nuvemshop_oauth_key missing) — the verify token was not saved",
    };
  }

  const r = await gravar(
    authUser,
    {
      verify_token_encrypted: cifrado,
      verify_token_created_at: new Date().toISOString(),
      updated_by: authUser.id,
    },
    "platform_meta_app.verify_token_rotated",
    { campos: ["verify_token_encrypted"] },
  );
  if (!r.ok) return r;

  return { ok: true, verifyToken };
}
