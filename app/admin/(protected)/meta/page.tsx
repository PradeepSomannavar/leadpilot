import { notFound } from "next/navigation";

import { loadAuthUser } from "@/lib/auth/server";
import { appDaMetaDoAmbiente } from "@/lib/channels/meta/app";
import { tagDeIdioma } from "@/lib/i18n/datas";
import type { Idioma } from "@/lib/i18n/idiomas";
import { createAdminClient } from "@/lib/supabase/admin";

import { FormularioDaMeta } from "./_form";

export const metadata = { title: "Installation Meta Official API" };
export const dynamic = "force-dynamic";

/**
 * A tela onde o dono da instalação cadastra o App da Meta — a chave secreta que
 * confere cada entrega do webhook e o token de verificação do handshake.
 */
export default async function Page() {
  const usuario = await loadAuthUser();
  if (!usuario?.is_platform_admin) notFound();

  // Server-side only (RLS ligada, zero policies, grants revogados de
  // anon/authenticated): o admin client é o único caminho.
  const { data, error } = await createAdminClient()
    .from("platform_meta_app")
    .select("app_secret_encrypted, verify_token_encrypted, verify_token_created_at, updated_at")
    .eq("id", 1)
    .maybeSingle();

  const linha = data as
    | {
        app_secret_encrypted: string | null;
        verify_token_encrypted: string | null;
        verify_token_created_at: string | null;
        updated_at: string | null;
      }
    | null;

  // O `.env` é o piso de rollback (`lib/channels/meta/app.ts`). Dizer que ele
  // existe é o que torna a precedência visível:
  const doAmbiente = appDaMetaDoAmbiente();

  return (
    <FormularioDaMeta
      temSegredoSalvo={Boolean(linha?.app_secret_encrypted)}
      temTokenSalvo={Boolean(linha?.verify_token_encrypted)}
      tokenGeradoEm={formatar(linha?.verify_token_created_at ?? null, usuario.idioma)}
      atualizadoEm={formatar(linha?.updated_at ?? null, usuario.idioma)}
      temNoAmbiente={Boolean(doAmbiente.appSecret && doAmbiente.verifyToken)}
      // Leitura que falhou não pode virar "nunca configurado": essa frase
      // levaria o dono a gerar um token por cima do que já está colado na Meta.
      leituraFalhou={Boolean(error)}
    />
  );
}

function formatar(iso: string | null, idioma: Idioma): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleString(tagDeIdioma(idioma), {
    // Fuso fixo pelo mesmo motivo de `/admin/google`: a linha é da INSTALAÇÃO,
    // não há organização de onde tirar um, e formatar no cliente faria o HTML …
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
}
