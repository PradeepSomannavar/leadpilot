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
 * The screen where the installation owner configures the Meta App — the secret
 * key that verifies each webhook delivery and the handshake verification token.
 */
export default async function Page() {
  const usuario = await loadAuthUser();
  if (!usuario?.is_platform_admin) notFound();

  // Server-side only (RLS enabled, no policies, grants revoked for
  // anon/authenticated): the admin client is the only path.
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

  // `.env` is the rollback baseline (`lib/channels/meta/app.ts`). Reporting
  // whether it exists makes precedence visible:
  const doAmbiente = appDaMetaDoAmbiente();

  return (
    <FormularioDaMeta
      temSegredoSalvo={Boolean(linha?.app_secret_encrypted)}
      temTokenSalvo={Boolean(linha?.verify_token_encrypted)}
      tokenGeradoEm={formatar(linha?.verify_token_created_at ?? null, usuario.idioma)}
      atualizadoEm={formatar(linha?.updated_at ?? null, usuario.idioma)}
      temNoAmbiente={Boolean(doAmbiente.appSecret && doAmbiente.verifyToken)}
      // A failed read must not become "never configured": that message would
      // lead the owner to generate a token over the one already pasted into Meta.
      leituraFalhou={Boolean(error)}
    />
  );
}

function formatar(iso: string | null, idioma: Idioma): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleString(tagDeIdioma(idioma), {
    // Fixed timezone for the same reason as `/admin/google`: this row belongs to the
    // INSTALLATION, no organization provides a timezone, and client formatting would make the HTML …
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
}
