/** Configurações › Sua empresa › Recursos opcionais. */
import { redirect } from "next/navigation";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { LinhaDoRecurso } from "@/components/recursos-opcionais/LinhaDoRecurso";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { translate } from "@/lib/i18n/dicionario";
import {
  COMPANY_MODULES,
  OPTIONAL_FEATURES,
  STATE_LABEL,
  featureState,
  companyModuleEntryPoint,
  type OptionalFeature,
} from "@/lib/recursos-opcionais/catalogo";
import { companySources } from "@/lib/recursos-opcionais/estado";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const metadata = { title: "Optional features" };

const PAPEL_QUE_DECIDE: Record<Exclude<OptionalFeature["quemDecide"], "dono_do_servidor">, Role> = {
  admin: "admin",
  manager: "manager",
};

export default async function RecursosOpcionaisPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const dono = user.is_platform_admin && !user.support;
  if (!dono && ROLE_RANK[activeOrg.role] < ROLE_RANK.manager) redirect("/403");

  const idioma = user.idioma;
  // Admin client: `platform_config` não tem policy. O id da organização vem da sessão.
  const fontes = await companySources(createAdminClient(), activeOrg.orgId);
  const podeAbrir = (r: OptionalFeature): boolean =>
    dono ||
    (r.quemDecide !== "dono_do_servidor" && ROLE_RANK[activeOrg.role] >= ROLE_RANK[PAPEL_QUE_DECIDE[r.quemDecide]]);

  const modulos = COMPANY_MODULES;
  const daEmpresa = OPTIONAL_FEATURES.filter((r) => r.nivel === "organizacao");
  const deCadaAgente = OPTIONAL_FEATURES.filter((r) => r.nivel === "agente");

  /** Recurso que depende de módulo desligado no servidor: a empresa sabe que existe e a quem pedir. */
  const semModulo = (r: OptionalFeature): boolean =>
    !!r.modulo && fontes.modulos !== null && !fontes.modulos.includes(r.modulo);

  const linha = (r: OptionalFeature) => {
    const estado = featureState(r, fontes);
    const rotulo = semModulo(r)
      ? translate("Turned off by whoever administers the server", idioma)
      : translate(STATE_LABEL[estado], idioma);
    return (
      <LinhaDoRecurso
        key={r.id}
        recurso={r}
        estado={estado}
        rotuloDoEstado={rotulo}
        ajustar={!semModulo(r) && r.href && podeAbrir(r) ? r.href : null}
        idioma={idioma}
      />
    );
  };

  return (
    <div className="flex h-full flex-col gap-8 overflow-y-auto p-6">
      <CabecalhoDaSubTela className="space-y-1" titulo={translate("Optional features", idioma)} idioma={idioma}>
        <p className="max-w-2xl text-sm text-muted-foreground">
          {translate(
            "Everything that turns on and off, in one place. Each feature is still turned on from its own screen: the Adjust button takes you there.",
            idioma,
          )}
        </p>
      </CabecalhoDaSubTela>

      <section className="space-y-3" aria-labelledby="recursos-modulos">
        <div className="space-y-1">
          <h2 id="recursos-modulos" className="text-lg font-semibold">
            {translate("This installation's modules", idioma)}
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {translate(
              "Whoever administers the server decides whether they exist here. If it's off, ask that person.",
              idioma,
            )}
          </p>
        </div>
        <ul className="space-y-3">
          {modulos.map((r) => {
            const estado = featureState(r, fontes);
            const porta = r.modulo ? companyModuleEntryPoint(r.modulo) : null;
            return (
              <LinhaDoRecurso
                key={r.id}
                recurso={r}
                estado={estado}
                rotuloDoEstado={
                  estado === "ligado"
                    ? translate("Available in this installation", idioma)
                    : estado === "desligado"
                      ? translate("Turned off by whoever administers the server", idioma)
                      : translate(STATE_LABEL[estado], idioma)
                }
                ajustar={
                  estado === "ligado" && porta && (dono || ROLE_RANK[activeOrg.role] >= ROLE_RANK[porta.minRole ?? "viewer"])
                    ? porta.href
                    : null
                }
                idioma={idioma}
              />
            );
          })}
        </ul>
      </section>

      <section className="space-y-3" aria-labelledby="recursos-empresa">
        <h2 id="recursos-empresa" className="text-lg font-semibold">
          {translate("Your company's", idioma)}
        </h2>
        <ul className="space-y-3">{daEmpresa.map(linha)}</ul>
      </section>

      <section className="space-y-3" aria-labelledby="recursos-agente">
        <div className="space-y-1">
          <h2 id="recursos-agente" className="text-lg font-semibold">
            {translate("In each agent", idioma)}
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {translate("These are turned on in each agent, under AI Agent › Agents.", idioma)}
          </p>
        </div>
        <ul className="space-y-3">{deCadaAgente.map(linha)}</ul>
      </section>
    </div>
  );
}
