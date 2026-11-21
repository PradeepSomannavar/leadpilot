import { notFound } from "next/navigation";
import { headers } from "next/headers";

import { configuracaoDoAmbiente, enderecoDeRetorno, origemLocalDosCabecalhos } from "@/lib/agenda/google/config";
import { loadAuthUser } from "@/lib/auth/server";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { createAdminClient } from "@/lib/supabase/admin";

import { FormularioDoGoogle } from "./_form";

export const metadata = { title: "Installation Google Calendar" };
export const dynamic = "force-dynamic";

/** A tela onde o dono da instalação cadastra o app OAuth do Google. */
export default async function Page() {
  const usuario = await loadAuthUser();
  if (!usuario?.is_platform_admin) notFound();
  const cabecalhos = await headers();
  const origemLocal = origemLocalDosCabecalhos(cabecalhos);

  // A tabela é server-side only (RLS ligada, zero policies, grants revogados de
  // anon/authenticated), então o admin client é o único caminho — como em …
  const { data } = await createAdminClient()
    .from("platform_google_oauth")
    .select("client_id, client_secret_encrypted, updated_at")
    .eq("id", 1)
    .maybeSingle();

  const linha = data as
    | { client_id: string | null; client_secret_encrypted: string | null; updated_at: string | null }
    | null;

  // O que o `.env` traz, para a tela poder dizer de ONDE vem o que está em
  // vigor.
  const doAmbiente = configuracaoDoAmbiente();

  return (
    <FormularioDoGoogle
      clientIdSalvo={linha?.client_id ?? null}
      temSegredoSalvo={Boolean(linha?.client_secret_encrypted)}
      atualizadoEm={
        linha?.updated_at
          ? new Date(linha.updated_at).toLocaleString(tagDeIdioma(usuario.idioma), {
              // Fuso fixo porque a coluna é da INSTALAÇÃO: não há organização
              // resolvida nesta tela de onde tirar um, e formatar no cliente …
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
