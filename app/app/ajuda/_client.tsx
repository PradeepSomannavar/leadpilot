"use client";

import Link from "next/link";

import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { visibleBlocks } from "@/lib/ajuda/hub";
import { interfaceDestinations } from "@/lib/navigation/interface";
import { BlocoDoPapel } from "./_papel";

export function AjudaConteudo() {
  const t = useT();
  const { user, activeOrg } = useAuth();
  // Same context enriched by the layout, and the same rule as the Sidebar.
  // Empty arrays are intentional: undefined would turn off these filters.
  const destinations = interfaceDestinations(
    activeOrg?.interface_settings,
    user.is_platform_admin && !user.support,
    activeOrg?.role ?? null,
    activeOrg?.modulos_ligados ?? [],
    activeOrg?.capacidades_ligadas ?? [],
  );
  // Update reads also allow platform access during support. This is not the
  // role bypass used by regular shortcuts (settings/atualizacao/page.tsx).
  const blocks = visibleBlocks(user.is_platform_admin, destinations);

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Help")}</h1>
        <p className="text-sm text-muted-foreground">
          {t(
            "The path for each task, and where to go when something does not go as expected.",
          )}
        </p>
      </header>

      {/* Apply role visibility BEFORE indexing: "can I?" before "where?". */}
      <BlocoDoPapel papel={activeOrg?.role ?? null} destinos={destinations} />

      <div className="grid gap-6 md:grid-cols-2">
        {blocks.map((block) => (
          <section key={block.titulo} className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {t(block.titulo)}
            </h2>
            <ul className="flex flex-col divide-y rounded-lg border">
              {block.itens.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    data-testid={`ajuda-${item.href.replace(/\//g, "-")}`}
                    className="flex min-h-11 flex-col gap-0.5 p-3 hover:bg-muted/50"
                  >
                    <span className="text-sm font-medium">{t(item.texto)}</span>
                    <span className="text-xs text-muted-foreground">{t(item.detalhe)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
