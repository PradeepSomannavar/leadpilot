import Link from "next/link";
import { notFound } from "next/navigation";

import { Card } from "@/components/ui/card";
import { loadAuthUser } from "@/lib/auth/server";
import { tagDeIdioma } from "@/lib/i18n/dates";
import { translate } from "@/lib/i18n/dicionario";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata = { title: "Installation extensions" };
export const dynamic = "force-dynamic";

/** EXTENSIONS, AS SEEN BY THE SERVER OWNER. */
export default async function Page() {
  const user = await loadAuthUser();
  if (!user?.is_platform_admin) notFound();
  const idioma = normalizeLanguage(user.locale);
  const t = (s: string) => translate(s, idioma);

  const db = createAdminClient();
  const [catalogs, installations, links] = await Promise.all([
    db.from("extension_catalogs").select("id,origin,revision,digest,admitted_at").order("admitted_at", { ascending: false }),
    // Removal here is a soft delete: the row remains with `removed_at` set.
    db
      .from("extension_installations")
      .select("id,publisher,name,version,installed_at")
      .is("removed_at", null)
      .order("installed_at", { ascending: false }),
    db.from("organization_extensions").select("installation_id,enabled"),
  ]);

  const byInstallation = new Map<string, { ligadas: number; total: number }>();
  for (const v of links.data ?? []) {
    const current = byInstallation.get(v.installation_id) ?? { ligadas: 0, total: 0 };
    current.total += 1;
    if (v.enabled) current.ligadas += 1;
    byInstallation.set(v.installation_id, current);
  }

  const readableDate = (iso: string) =>
    new Date(iso).toLocaleDateString(tagDeIdioma(idioma), {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

  return (
    <div className="space-y-6" data-testid="tela-extensoes-da-instalacao">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Installation extensions")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-text-muted">
          {t(
            "What this server knows, where it came from, and who is using it. Installing and configuring is still done inside each company.",
          )}
        </p>
      </div>

      <Card className="p-5">
        <h2 className="text-base font-semibold">{t("Where extensions come from")}</h2>
        <p className="text-sm text-text-muted">
          {t("The catalog allowed on this server. It's the source the installer accepts.")}
        </p>
        <div className="mt-3 space-y-3">
          {(catalogs.data ?? []).length === 0 ? (
            <p data-testid="extensoes-sem-catalogo" className="text-sm text-text-muted">
              {t(
                "No catalog allowed yet — until there is one, there's no extension to install.",
              )}
            </p>
          ) : (
            (catalogs.data ?? []).map((c) => (
              <div key={c.id} data-testid={`catalogo-${c.id}`} className="text-sm">
                <p className="font-medium break-all">{c.origin}</p>
                <p className="text-xs text-text-muted">
                  {t("Review")} {c.revision} · {t("allowed on")} {readableDate(c.admitted_at)} ·{" "}
                  {/* The first 12 characters of the digest: identifies the revision in a support
                      conversation without becoming a 64-character wall on the screen. */}
                  {t("fingerprint")} {c.digest.slice(0, 12)}
                </p>
              </div>
            ))
          )}
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="text-base font-semibold">{t("Installed on this server")}</h2>
        <p className="text-sm text-text-muted">
          {t("Each extension is installed once on the server and turned on per company.")}
        </p>
        <div className="mt-3 space-y-3">
          {(installations.data ?? []).length === 0 ? (
            <p data-testid="extensoes-sem-instalacao" className="text-sm text-text-muted">
              {t("No extensions installed yet.")}
            </p>
          ) : (
            (installations.data ?? []).map((e) => {
              const usage = byInstallation.get(e.id) ?? { ligadas: 0, total: 0 };
              return (
                <div key={e.id} data-testid={`extensao-${e.publisher}-${e.name}`} className="text-sm">
                  <p className="font-medium">
                    {e.publisher}/{e.name}{" "}
                    <span className="font-normal text-text-muted">v{e.version}</span>
                  </p>
                  <p className="text-xs text-text-muted">
                    {/* The count separates ON from merely linked: an extension
                        present in ten companies and on in none is a different
                        piece of data from "nobody installed it", and it disappears if the screen counts only
                        links. */}
                    {usage.total === 0
                      ? t("No company uses this extension")
                      : `${usage.ligadas} ${t("of")} ${usage.total} ${t("company(ies) with it turned on")}`}
                    {" · "}
                    {t("installed on")} {readableDate(e.installed_at)}
                  </p>
                </div>
              );
            })
          )}
        </div>
      </Card>

      <p className="text-sm text-text-muted">
        {t("To install or configure an extension, go into the company:")}{" "}
        <Link
          href="/app/extensions"
          data-testid="ponteiro-extensoes-da-empresa"
          className="font-medium text-text underline underline-offset-4"
        >
          {t("Company extensions →")}
        </Link>
      </p>
    </div>
  );
}
