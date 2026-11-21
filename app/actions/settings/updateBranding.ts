"use server";

import { headers } from "next/headers";

import { audit } from "@/lib/audit";
import { escritaDeAdminOuRecusa } from "@/lib/auth/escritaDeAdminOuRecusa";
import { invalidarMarcaDaInstalacao } from "@/lib/branding/instalacao";
import { normalizarHex } from "@/lib/branding/rampa";
import { respostaParaOperador } from "@/lib/erros/para-operador";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { platformBrandingSchema, type PlatformBrandingInput } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";

export type UpdateBrandingResult =
  | { ok: true }
  | { ok: false; error: string; details?: unknown };

/**
 * Troca a marca da INSTALAÇÃO — nome, logo, cor e o selo — sem SSH e sem
 * reiniciar a stack.
 */
export async function updateBranding(
  input: PlatformBrandingInput,
): Promise<UpdateBrandingResult> {
  const parsed = platformBrandingSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "validation_failed", details: parsed.error.flatten() };
  }

  const escrita = await escritaDeAdminOuRecusa();
  if (!escrita.ok) return escrita;
  const { user: authUser } = escrita.ctx;

  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");
  const ip = ipDoCliente(hdrs);
  const userAgent = hdrs.get("user-agent") ?? null;

  const valores = {
    app_name: parsed.data.app_name,
    logo_url: parsed.data.logo_url,
    // Normaliza porque o CHECK do banco é `^#[0-9a-f]{6}$`: `#FFF` e `#FFFFFF`
    // passam pelo Zod (o validador do domínio aceita as duas formas) e só um dos …
    accent_hex: parsed.data.accent_hex === null ? null : normalizarHex(parsed.data.accent_hex),
    // Mesma normalização e MESMO CHECK da irmã (#2482): `#FFF` passa pelo
    // domínio e não passa pelo banco, e normalizar aqui é o que faz "mudou?" …
    accent_dark_hex:
      parsed.data.accent_dark_hex === null ? null : normalizarHex(parsed.data.accent_dark_hex),
    show_powered_by: parsed.data.show_powered_by,
    // A linha passa a ser HUMANA. É o que impede a semeadura do `.env` de
    // reescrever a escolha no render seguinte — inclusive quando a escolha foi …
    seeded_from_env: false,
    updated_by: authUser.id,
    // Uma configuração nova apaga o alarme da anterior. Se a cor gravada agora
    // também for recusada, `EstiloDaMarca` reacende no primeiro render — o que …
    fallback_at: null,
    fallback_reason: null,
  };

  const { error } = await createAdminClient()
    .from("platform_branding")
    // `upsert` e não `update`: numa instalação com o `.env` sem marca nenhuma a
    // linha ainda não existe (a semeadura só corre quando há o que promover), e
    // um `update` casaria zero linhas devolvendo sucesso — a tela diria "salvo"
    // e nada seria gravado. É o mesmo modo de falha que a issue #144 mediu em
    // `organizations`, e a única defesa é não escrever a query que o permite.
    .upsert({ id: 1, ...valores }, { onConflict: "id" });
  // #3747: `platform_branding_accent_hex` e `_accent_dark_hex` têm frase própria
  // no mapeador (a cor precisa ser hexadecimal); o cru fica no log.
  if (error) {
    return respostaParaOperador(error, {
      contexto: "[marca] failed to save the installation branding",
    });
  }

  // No MESMO processo que renderiza (na VPS há um processo de app só), então a
  // troca aparece no próximo render sem esperar o TTL.
  invalidarMarcaDaInstalacao();

  await audit({
    action: "platform_branding.updated",
    actorUserId: authUser.id,
    // Sem `organizationId`: a marca da instalação não pertence a tenant nenhum.
    resourceType: "platform_branding",
    // `null`, e NÃO `"1"`. `api_audit_log.resource_id` é `uuid`: a chave natural
    // do singleton faria o INSERT do audit estourar com 22P02 — e como audit é …
    resourceId: null,
    requestId,
    ip,
    userAgent,
    actingAsPlatformAdmin: true,
    metadata: {
      // Quais campos foram DECLARADOS, nunca os valores. O hex da marca é
      // identidade, e a auditoria é lida por quem opera a plataforma — mesma …
      fields_changed: Object.keys(parsed.data),
      accent_definido: parsed.data.accent_hex !== null,
      logo_definido: parsed.data.logo_url !== null,
    },
  });

  return { ok: true };
}
