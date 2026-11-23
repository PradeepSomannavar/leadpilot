import { notFound } from "next/navigation";

import { loadAuthUser } from "@/lib/auth/server";
import { estadoDosDestinosInternos } from "@/lib/automation/destinos-internos-autorizados";
import { traduzir } from "@/lib/i18n/dicionario";

import { FormularioDeDestinosInternos } from "./_form";

export const metadata = { title: "Internal destinations" };
export const dynamic = "force-dynamic";

/**
 * The screen where the INSTALLATION administrator authorizes internal network
 * destinations — decision 22-d, issue #1004.
 */
export default async function Page() {
  const usuario = await loadAuthUser();
  if (!usuario?.is_platform_admin) notFound();

  const estado = await estadoDosDestinosInternos();

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          {traduzir("Internal destinations", usuario.idioma)}
        </h1>
        <p className="text-sm text-muted-foreground">
          {traduzir(
            "Addresses on this server's network that the installation can reach.",
            usuario.idioma,
          )}
        </p>
      </div>
      <FormularioDeDestinosInternos
        listaInicial={[...estado.lista]}
        vemDoPiso={estado.vemDoPiso}
      />
    </div>
  );
}
