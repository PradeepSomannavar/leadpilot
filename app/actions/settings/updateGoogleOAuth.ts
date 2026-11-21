"use server";

import { headers } from "next/headers";
import { z } from "zod";

import { invalidarCredencialDoGoogle } from "@/lib/agenda/google/config";
import { FORMATO_DO_CLIENT_SECRET } from "@/lib/agenda/google/oauth";
import { audit } from "@/lib/audit";
import { escritaDeAdminOuRecusa } from "@/lib/auth/escritaDeAdminOuRecusa";
import { respostaParaOperador } from "@/lib/erros/para-operador";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";

export type UpdateGoogleOAuthResult =
  | { ok: true }
  | { ok: false; error: string; details?: unknown };

/** Cadastra o app OAuth do Google DESTA INSTALAÇÃO — sem SSH e sem editar `.env`. */
const entradaSchema = z.object({
  // Formato real de um client id do Google. Validar aqui evita que quem colou o
  // campo errado descubra só no `redirect_uri_mismatch`, que aponta para o …
  client_id: z.string().trim().min(10).max(300),
  /**
   * OPCIONAL de propósito: permite corrigir só o client id sem redigitar o
   * segredo, que a tela nunca mostra de volta.
   */
  client_secret: z
    .string()
    .trim()
    .min(10)
    .max(300)
    .regex(FORMATO_DO_CLIENT_SECRET, "client_secret_invalido")
    .optional(),
});

export type GoogleOAuthInput = z.infer<typeof entradaSchema>;

export async function updateGoogleOAuth(input: GoogleOAuthInput): Promise<UpdateGoogleOAuthResult> {
  const escrita = await escritaDeAdminOuRecusa();
  if (!escrita.ok) return escrita;
  const { user: authUser } = escrita.ctx;

  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) {
    // O formato do secret merece frase própria, e não o genérico `invalid_input`:
    const erroDoSecret = parsed.error.flatten().fieldErrors.client_secret;
    if (erroDoSecret?.includes("client_secret_invalido")) {
      return {
        ok: false,
        error:
          "The secret key has characters that never appear in a Google key (such as quotes, commas or spaces). Copy only the value that starts with GOCSPX-, with nothing pasted after it.",
      };
    }
    return { ok: false, error: "invalid_input", details: parsed.error.flatten() };
  }

  const admin = createAdminClient();
  const valores: Record<string, unknown> = {
    client_id: parsed.data.client_id,
    updated_by: authUser.id,
  };

  if (parsed.data.client_secret) {
    const cifrado = await encryptWebhookSecret(admin, parsed.data.client_secret);
    if (!cifrado) {
      return {
        ok: false,
        error:
          "encryption unavailable in this installation (GUC app.nuvemshop_oauth_key missing) — the secret was not saved",
      };
    }
    valores.client_secret_encrypted = cifrado;
  }

  const { error } = await admin
    .from("platform_google_oauth")
    // `upsert` e não `update`: a linha não existe numa instalação que nunca
    // configurou o Google, e um `update` casaria zero linhas devolvendo SUCESSO
    // — a tela diria "salvo" e nada seria gravado. É o modo de falha que a issue
    // #144 mediu em `organizations`, e a defesa é não escrever a query que o
    // permite.
    .upsert({ id: 1, ...valores }, { onConflict: "id" });
  // #3747: o toast recebe a frase do operador; o texto do Postgres (com o nome
  // da constraint e da relação) fica no `logger.error`, dentro do mapeador.
  if (error) {
    return respostaParaOperador(error, {
      contexto: "[google.oauth] failed to save the installation credential",
    });
  }

  // No MESMO processo que renderiza (na VPS há um processo de app só), então a
  // credencial nova vale no próximo render sem esperar o TTL de 30s.
  invalidarCredencialDoGoogle();

  const cabecalhos = await headers();
  await audit({
    action: "platform_google_oauth.updated",
    actorUserId: authUser.id,
    // Sem `organizationId`: a credencial da instalação não pertence a tenant
    // nenhum, e carimbar a organização ativa faria a trilha sugerir que a …
    resourceType: "platform_google_oauth",
    // `null`, e NÃO `"1"`: `api_audit_log.resource_id` é `uuid`, e a chave
    // natural do singleton faria o INSERT do audit estourar com 22P02.
    resourceId: null,
    requestId: cabecalhos.get("x-request-id") ?? undefined,
    ip: ipDoCliente(cabecalhos) ?? undefined,
    userAgent: cabecalhos.get("user-agent") ?? undefined,
    actingAsPlatformAdmin: true,
    metadata: {
      // O QUE mudou, jamais o valor. Registrar o client id numa trilha que quem
      // opera a plataforma lê é metade do par; o segredo, nem em metadata.
      campos: Object.keys(valores).filter((k) => k !== "updated_by"),
      segredo_trocado: Boolean(parsed.data.client_secret),
    },
  });

  return { ok: true };
}
