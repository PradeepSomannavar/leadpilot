import { notFound } from "next/navigation";
import { headers } from "next/headers";

import { configuracaoDoAmbiente, enderecoDeRetorno, origemLocalDosCabecalhos } from "@/lib/agenda/google/config";
import { loadAuthUser } from "@/lib/auth/server";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { createAdminClient } from "@/lib/supabase/admin";

import { FormularioDoGoogle } from "./_form";

export const metadata = { title: "Installation Google Calendar" };
export const dynamic = "force-dynamic";

/** The screen where the installation owner configures the Google OAuth app. */
export default async function Page() {
  const user = await loadAuthUser();
  if (!user?.is_platform_admin) notFound();
  const requestHeaders = await headers();
  const localOrigin = origemLocalDosCabecalhos(requestHeaders);

  // This table is server-side only (RLS enabled, no policies, grants revoked for
  // anon/authenticated), so the admin client is the only path — as in …
  const { data } = await createAdminClient()
    .from("platform_google_oauth")
    .select("client_id, client_secret_encrypted, updated_at")
    .eq("id", 1)
    .maybeSingle();

  const row = data as
    | { client_id: string | null; client_secret_encrypted: string | null; updated_at: string | null }
    | null;

  // What `.env` provides, so the screen can say WHERE the effective value
  // comes from.
  const fromEnv = configuracaoDoAmbiente();

  return (
    <FormularioDoGoogle
      clientIdSalvo={row?.client_id ?? null}
      temSegredoSalvo={Boolean(row?.client_secret_encrypted)}
      atualizadoEm={
        row?.updated_at
          ? new Date(row.updated_at).toLocaleString(tagDeIdioma(user.idioma), {
              // Fixed timezone because the column belongs to the INSTALLATION: no
              // organization is resolved on this screen to provide one, and formatting client-side …
              timeZone: "America/Sao_Paulo",
              dateStyle: "short",
              timeStyle: "short",
            })
          : null
      }
      temNoAmbiente={fromEnv !== null}
      enderecoDeRetorno={enderecoDeRetorno(localOrigin ?? undefined)}
    />
  );
}
