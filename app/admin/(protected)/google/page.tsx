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
  const usuario = await loadAuthUser();
  if (!usuario?.is_platform_admin) notFound();
  const cabecalhos = await headers();
  const origemLocal = origemLocalDosCabecalhos(cabecalhos);

  // This table is server-side only (RLS enabled, no policies, grants revoked for
  // anon/authenticated), so the admin client is the only path — as in …
  const { data } = await createAdminClient()
    .from("platform_google_oauth")
    .select("client_id, client_secret_encrypted, updated_at")
    .eq("id", 1)
    .maybeSingle();

  const linha = data as
    | { client_id: string | null; client_secret_encrypted: string | null; updated_at: string | null }
    | null;

  // What `.env` provides, so the screen can say WHERE the effective value
  // comes from.
  const doAmbiente = configuracaoDoAmbiente();

  return (
    <FormularioDoGoogle
      clientIdSalvo={linha?.client_id ?? null}
      temSegredoSalvo={Boolean(linha?.client_secret_encrypted)}
      atualizadoEm={
        linha?.updated_at
          ? new Date(linha.updated_at).toLocaleString(tagDeIdioma(usuario.idioma), {
              // Fixed timezone because the column belongs to the INSTALLATION: no
              // organization is resolved on this screen to provide one, and formatting client-side …
              timeZone: "America/Sao_Paulo",
              dateStyle: "short",
              timeStyle: "short",
            })
          : null
      }
      temNoAmbiente={doAmbiente !== null}
      enderecoDeRetorno={enderecoDeRetorno(origemLocal ?? undefined)}
    />
  );
}
