import { notFound } from "next/navigation";

import { loadAuthUser } from "@/lib/auth/server";
import { internalDestinationsState } from "@/lib/automation/destinos-internos-autorizados";
import { translate } from "@/lib/i18n/dicionario";

import { FormularioDeDestinosInternos } from "./_form";

export const metadata = { title: "Internal destinations" };
export const dynamic = "force-dynamic";

/**
 * The screen where the INSTALLATION administrator authorizes internal network
 * destinations — decision 22-d, issue #1004.
 */
export default async function Page() {
  const user = await loadAuthUser();
  if (!user?.is_platform_admin) notFound();

  const state = await internalDestinationsState();

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          {translate("Internal destinations", user.idioma)}
        </h1>
        <p className="text-sm text-muted-foreground">
          {translate(
            "Addresses on this server's network that the installation can reach.",
            user.idioma,
          )}
        </p>
      </div>
      <FormularioDeDestinosInternos
        listaInicial={[...state.lista]}
        vemDoPiso={state.vemDoPiso}
      />
    </div>
  );
}
