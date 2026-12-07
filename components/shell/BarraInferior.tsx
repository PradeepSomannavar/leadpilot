"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { QueueCounter } from "@/components/shell/ContadorDaFila";
import { CaseCounter } from "@/components/shell/ContadorDeCasos";
import { NavigationDrawer } from "@/components/shell/MobileSidebar";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { sidebarGroups, type NavDestination } from "@/lib/navigation/registry";
import { useFooterElement, type FooterElement } from "@/lib/ui/rodape-ocupado";
import { usePrefetchOnIntent } from "@/hooks/navigation/prefetchPorIntencao";
import { cn } from "@/lib/utils";

export const BOTTOM_BAR: FooterElement = {
  dono: "components/shell/BarraInferior.tsx",
  distancia: 0,
  altura: 0,
};

const PREFERRED = [
  "/app/inbox",
  "/app/kanban",
  "/app/agenda",
  "/app/metrics",
  "/app/contacts",
  "/app/ai/cases",
] as const;

const SLOTS = 4;

export function BottomBar() {
  const intent = usePrefetchOnIntent();
  const t = useT();
  const pathname = usePathname();
  const { user, activeOrg } = useAuth();
  const anchor = useFooterElement(BOTTOM_BAR);

  const visibleItems = new Map<string, NavDestination>();
  for (const { items } of sidebarGroups(
    user.is_platform_admin && !user.support,
    activeOrg?.role ?? null,
    activeOrg?.interface_settings,
    activeOrg?.modulos_ligados ?? [],
    activeOrg?.capacidades_ligadas ?? [],
  )) {
    for (const item of items) visibleItems.set(item.href, item);
  }

  const tabs = PREFERRED.map((href) => visibleItems.get(href))
    .filter((d): d is NavDestination => d !== undefined)
    .slice(0, SLOTS);

  if (tabs.length === 0) return null;

  return (
    <nav
      ref={anchor}
      aria-label={t("Quick navigation")}
      // Âncora de medição para `tests/e2e/celular-cabe-na-tela.spec.ts`, no
      // padrão `data-*` que o quadro do funil já usa (`data-quadro-do-funil` …
      data-barra-inferior
      style={{ bottom: BOTTOM_BAR.distancia }}
      className="ds-surge fixed inset-x-0 z-40 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur md:hidden"
    >
      <ul className="flex items-stretch justify-around py-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const here = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          return (
            <li key={tab.href} className="flex min-w-0 flex-1">
              <Link
                href={tab.href}
                {...intent(tab.href)}
                aria-current={here ? "page" : undefined}
                className={cn(
                  "relative flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 py-1",
                  "transition-[color,background-color] duration-fast",
                  here ? "text-accent" : "text-muted-foreground",
                )}
              >
                <Icon size={22} weight={here ? "fill" : "regular"} aria-hidden />
                <span className="w-full truncate text-center text-[10px] leading-tight">
                  {t(tab.label)}
                </span>
                {tab.contador === "fila" && <QueueCounter compacto />}
                {tab.contador === "casos" && <CaseCounter compacto />}
              </Link>
            </li>
          );
        })}
        {/*
          A quinta vaga é a gaveta com o inventário completo. O botão dela mora
          dentro da própria `GavetaDeNavegacao`, e não aqui: o gate
          `tests/unit/controle-decorativo.test.ts` só aceita botão sem `onClick`
          quando ele está IMEDIATAMENTE dentro de um gatilho `asChild` — e ele
          mede isso pelas duas linhas anteriores. Passar o botão por prop daqui
          o faria acusar um botão correto. O porquê está em `MobileSidebar.tsx`.
        */}
        <li className="flex min-w-0 flex-1">
          <NavigationDrawer comoAba />
        </li>
      </ul>
    </nav>
  );
}
