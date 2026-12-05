import type { SupabaseClient } from "@supabase/supabase-js";
import { notFound } from "next/navigation";

import { LinhaDoRecurso } from "@/components/recursos-opcionais/LinhaDoRecurso";
import { loadAuthUser } from "@/lib/auth/server";
import { readDeliverySignature } from "@/lib/channels/assinatura-das-entregas";
import { tagDeIdioma } from "@/lib/i18n/datas";
import { loadInstallationBehavior } from "@/lib/instalacao/comportamento-servidor";
import { companiesForTemplate, readAiTemplate, databaseTemplateSummary } from "@/lib/instalacao/molde-de-ia-servidor";
import { MODULES_NOT_YET_ENABLEABLE, OPTIONAL_MODULES_BY_FLAG, enabledModules as loadEnabledModules, type OptionalModule } from "@/lib/instalacao/modulos";
import type { TipoDeSuspensao } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";
import { translate } from "@/lib/i18n/dicionario";
import {
  RECURSOS_OPCIONAIS,
  ROTULO_DO_ESTADO,
  estadoDoRecurso,
  type EstadoDoRecurso,
} from "@/lib/recursos-opcionais/catalogo";
import { detectarServidor } from "@/lib/recursos-opcionais/estado";

import { FormularioDeComportamento, FormularioDeModulos } from "./_form";
import { FormularioDoMoldeDeIa } from "./_molde-de-ia";

export const metadata = { title: "Optional features" };

/** For server-dependent settings, say "configured", not "enabled". */
const SERVER_LABEL: Record<EstadoDoRecurso, string> = {
  ...ROTULO_DO_ESTADO,
  ligado: "Configured",
  desligado: "Not configured",
  nao_verificado: "Can't be seen from here",
};
export const dynamic = "force-dynamic";

/**
 * Format on the SERVER, with a fixed timezone: client-side, served HTML
 * (container timezone) and hydration (browser timezone) would differ.
 */
function formatInstant(iso: string | null, tag: string): string | null {
  if (!iso) return null;
  return new Date(iso).toLocaleString(tag, {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });
}

/** The screen where the installation owner decides HOW it behaves, without SSH. */
export default async function Page() {
  const user = await loadAuthUser();
  if (!user?.is_platform_admin) notFound();
  const idioma = user.idioma;

  // The EFFECTIVE value (database row, `.env` as baseline): show what is
  // actually in effect, not what the row would say if it existed.
  const admin = createAdminClient();
  const [behavior, enabledModules, servidor, subscription, aiTemplate] = await Promise.all([
    loadInstallationBehavior(),
    loadEnabledModules(admin),
    detectarServidor(),
    readDeliverySignature(admin),
    readAiTemplate(admin),
  ]);
  // AI template for new companies (migration 9096). A failed read becomes
  // "none" on screen, with the list disabled:
  const currentTemplate = aiTemplate ?? null;
  const [templateCompanies, templateSummary] = await Promise.all([
    aiTemplate === undefined ? Promise.resolve(null) : companiesForTemplate(admin, currentTemplate),
    currentTemplate ? databaseTemplateSummary(admin, currentTemplate) : Promise.resolve(null),
  ]);
  // Billing spec §7(h): the notice of how many disabling it releases appears only when enabled.
  const suspendedForBilling = enabledModules.includes("cobranca") ? await countSuspendedForBilling(admin) : 0;
  // A module not yet enableable in this version appears only if already enabled
  // in the database: it can be disabled, and others do not see a toggle that rejects them.
  const hiddenModules = MODULES_NOT_YET_ENABLEABLE.filter((m) => !enabledModules.includes(m));
  // `telefonia: null` because this screen is for the INSTALLATION: telephony is
  // configured per organization (the saved trunk), with no installation-wide value …
  const sources = { modulos: enabledModules, settings: null, servidor, telefonia: null };

  // Modules NOT enabled with a toggle here (table modules, ADR-0002) appear with
  // their installation path, derived from the catalog rather than a hard-coded list.
  const modulesOnOtherScreen = RECURSOS_OPCIONAIS.filter(
    (r) =>
      r.nivel === "instalacao" &&
      r.modulo &&
      !(OPTIONAL_MODULES_BY_FLAG as readonly OptionalModule[]).includes(r.modulo),
  );
  const otherKeys = RECURSOS_OPCIONAIS.filter(
    (r) => r.nivel === "instalacao" && !r.modulo && r.href !== "/admin/sistema",
  );
  const serverResources = RECURSOS_OPCIONAIS.filter((r) => r.nivel === "servidor");

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{translate("Optional features", idioma)}</h1>
        <p className="text-sm text-muted-foreground">
          {translate(
            "Everything that turns on and off in this installation, in one place. It applies to every company hosted here.",
            idioma,
          )}
        </p>
      </div>

      <section className="space-y-3" aria-labelledby="bloco-modulos">
        <h2 id="bloco-modulos" className="text-lg font-semibold">
          {translate("Modules", idioma)}
        </h2>
        <FormularioDeModulos ligados={enabledModules} escondidos={hiddenModules} suspensasPorCobranca={suspendedForBilling} />
        {modulesOnOtherScreen.length > 0 && (
          <ul className="space-y-3">
            {modulesOnOtherScreen.map((r) => {
              const resourceState = estadoDoRecurso(r, sources);
              return (
                <LinhaDoRecurso
                  key={r.id}
                  recurso={r}
                  estado={resourceState}
                  rotuloDoEstado={translate(ROTULO_DO_ESTADO[resourceState], idioma)}
                  ajustar={r.href}
                  idioma={idioma}
                />
              );
            })}
          </ul>
        )}
      </section>

      <section className="space-y-3" aria-labelledby="bloco-comportamento">
        <h2 id="bloco-comportamento" className="text-lg font-semibold">
          {translate("Behavior", idioma)}
        </h2>
        <FormularioDeComportamento
          inicial={behavior}
          assinatura={
            subscription && {
              assinadas: subscription.assinadas,
              ultimaAssinada: formatInstant(subscription.ultimaAssinadaEm, tagDeIdioma(idioma)),
              ultimaSemAssinatura: formatInstant(subscription.ultimaSemAssinaturaEm, tagDeIdioma(idioma)),
            }
          }
        />
        <FormularioDoMoldeDeIa inicial={currentTemplate} empresas={templateCompanies} resumoInicial={templateSummary} />
        <ul className="space-y-3">
          {otherKeys.map((r) => (
            <LinhaDoRecurso
              key={r.id}
              recurso={r}
              estado="nao_verificado"
              rotuloDoEstado={translate("See it on its own screen", idioma)}
              ajustar={r.href}
              idioma={idioma}
            />
          ))}
        </ul>
      </section>

      <section className="space-y-3" aria-labelledby="bloco-servidor">
        <div className="space-y-1">
          <h2 id="bloco-servidor" className="text-lg font-semibold">
            {translate("Depends on the server", idioma)}
          </h2>
          <p className="text-sm text-muted-foreground">
            {translate(
              "Read-only. These depend on a credential or the server's environment file. No secret value appears here.",
              idioma,
            )}
          </p>
        </div>
        <ul className="space-y-3">
          {serverResources.map((r) => {
            const resourceState = estadoDoRecurso(r, sources);
            return (
              <LinhaDoRecurso
                key={r.id}
                recurso={r}
                estado={resourceState}
                rotuloDoEstado={translate(SERVER_LABEL[resourceState], idioma)}
                ajustar={r.href}
                idioma={idioma}
              />
            );
          })}
        </ul>
      </section>
    </div>
  );
}

const SUSPENDED_FOR_BILLING: TipoDeSuspensao = "cobranca";

/** Number of companies suspended for nonpayment. `null` = read failed; the screen does not claim a number it did not read. */
async function countSuspendedForBilling(db: SupabaseClient): Promise<number | null> {
  const { count, error } = await db
    .from("organizations")
    .select("id", { count: "exact", head: true })
    .eq("status", "suspended")
    .eq("suspended_kind", SUSPENDED_FOR_BILLING);
  return error ? null : (count ?? 0);
}
