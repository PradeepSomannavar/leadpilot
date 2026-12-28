"use client";
import Link from "next/link";
import { useT } from "@/hooks/i18n/useT";
import { usePathname } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { ArrowRight, BookOpen, CaretDoubleLeft, CaretDoubleRight, CaretDown, Gear } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import { toggleSidebar } from "@/app/actions/shell/toggleSidebar";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { ConnectionHealthDot } from "@/components/connections/ConnectionHealthDot";
import { CaseCounter } from "@/components/shell/CasesCounter";
import { QueueCounter } from "@/components/shell/QueueCounter";
import { TaskCounter } from "@/components/shell/TasksCounter";
import { VersionFooter } from "@/components/shell/VersionFooter";
import { ProductLogo, ProductMark } from "@/components/branding/ProductBranding";
import { isProductBranding } from "@/lib/branding";
import { useInstallationBranding } from "@/lib/branding/context";
import { FOOTER_GROUP, sidebarGroups } from "@/lib/navigation/registry";
import { groupClass, itemClass } from "@/lib/navigation/classes-estaveis";
import { usePrefetchOnIntent } from "@/hooks/navigation/prefetchByIntent";

const KEY_GROUPS_CLOSED = "sidebar-collapsed-groups";

interface SidebarContentProps {
  collapsed: boolean;
  showCollapseControl?: boolean;
  onNavigate?: () => void;
}

export function SidebarContent({
  collapsed,
  showCollapseControl = true,
  onNavigate,
}: SidebarContentProps) {
  const t = useT();
  const pathname = usePathname();
  const [isPending, startTransition] = useTransition();
  const { user, activeOrg } = useAuth();
  const intent = usePrefetchOnIntent();
  const all = sidebarGroups(
    user.is_platform_admin && !user.support,
    activeOrg?.role ?? null,
    activeOrg?.interface_settings,
    activeOrg?.modulos_ligados ?? [],
    activeOrg?.capacidades_ligadas ?? [],
  );
  const groups = all.filter((g) => g.group.id !== FOOTER_GROUP);
  const groupOfFooter = all.find((g) => g.group.id === FOOTER_GROUP);
  const footer = groupOfFooter?.group.hub;
  const help = groupOfFooter?.items.find((d) => d.href === "/app/help");

  const [groupsClosed, setGroupsClosed] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(KEY_GROUPS_CLOSED);
      if (saved) setGroupsClosed(new Set(JSON.parse(saved) as string[]));
    } catch {
      // Storage bloqueado (aba privada) — fica tudo aberto, que é o padrão.
    }
  }, []);
  function toggleGroup(id: string) {
    setGroupsClosed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        window.localStorage.setItem(KEY_GROUPS_CLOSED, JSON.stringify([...next]));
      } catch {
        // Clique continua funcionando nesta sessão; só não sobrevive a um F5.
      }
      return next;
    });
  }

  const brand = useInstallationBranding();
  const nameLocal = activeOrg?.marca?.nome ?? brand.name;
  const logo = activeOrg?.marca?.logoUrl || brand.logoUrl;
  const logoDark =
    activeOrg?.marca?.logoDarkUrl !== undefined
      ? activeOrg.marca.logoDarkUrl
      : activeOrg?.marca?.logoUrl
        ? null
        : brand.logoDarkUrl;
  const brandOfProduct = isProductBranding({ name: nameLocal, logoUrl: logo ?? null });

  return (
    <>
      <div
        className={cn(
          "flex h-14 items-center border-b px-4",
          collapsed ? "justify-center" : "justify-start",
        )}
      >
        {(logo || logoDark) && !collapsed ? (
          <div
            className={cn(
              "min-w-0 rounded-md",
              !logoDark && "dark:bg-white dark:px-2 dark:py-1 dark:shadow-sm",
            )}
          >
            {/* <img> em vez de next/image de propósito: a URL vem de quem hospeda
              (banco ou .env), e next/image exige allowlist de domínios fechada em
              build — a imagem pré-buildada rejeitaria o domínio do self-hoster.
              Altura fixa e largura livre porque a arte enviada tem proporção
              desconhecida; forçar as duas distorceria o logo de quem configurou. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {logo ? (
              <img
                src={logo}
                alt={nameLocal}
                className={cn(
                  "h-7 w-auto max-w-[min(10rem,100%)] object-contain",
                  logoDark && "dark:hidden",
                )}
              />
            ) : (
              <span className="block min-w-0 truncate dark:hidden" title={nameLocal}>
                {nameLocal}
              </span>
            )}
            {logoDark ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={logoDark}
                alt={nameLocal}
                className="hidden h-7 w-auto max-w-[min(10rem,100%)] object-contain dark:block"
              />
            ) : null}
          </div>
        ) : brandOfProduct ? (
          collapsed ? (
            <ProductMark nome={nameLocal} className="h-8 w-8" />
          ) : (
            <ProductLogo nome={nameLocal} className="h-8 w-auto" />
          )
        ) : (
          <span
            className={cn(
              "min-w-0 truncate font-semibold tracking-tight",
              collapsed && "sr-only",
            )}
            title={nameLocal}
          >
            {nameLocal}
          </span>
        )}
        {collapsed && !brandOfProduct && (
          <span aria-hidden className="text-lg font-bold text-primary">
            {[...nameLocal][0]?.toUpperCase() ?? brand.initial}
          </span>
        )}
        {showCollapseControl && !collapsed && (
          <div className="ml-auto shrink-0 pl-2">
            <ButtonOfCollapse
              collapsed={false}
              isPending={isPending}
              soIcone
              onClick={() => startTransition(() => toggleSidebar(collapsed))}
            />
          </div>
        )}
      </div>
      {showCollapseControl && collapsed && (
        <div className="border-b px-2 py-1">
          <ButtonOfCollapse
            collapsed
            isPending={isPending}
            onClick={() => startTransition(() => toggleSidebar(collapsed))}
          />
        </div>
      )}
      <nav
        className="flex-1 space-y-2 overflow-y-auto px-2 py-1"
        aria-label={t("Main navigation")}
      >
        {groups.map(({ group, items }) => {
          const titleId = `nav-grupo-${group.id}`;
          const open = collapsed || !groupsClosed.has(group.id);
          return (
            <div key={group.id} className={cn("space-y-1 nav-grupo", groupClass(group.id))}>
              {collapsed ? (
                <div aria-hidden className="mx-2 border-t first:hidden" />
              ) : (
                <h2 id={titleId}>
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    aria-expanded={open}
                    className="flex w-full items-center justify-between rounded-md px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
                  >
                    {t(group.label)}
                    <CaretDown
                      size={12}
                      weight="bold"
                      className={cn(
                        "shrink-0 text-text-subtle transition-transform",
                        !open && "-rotate-90",
                      )}
                      aria-hidden
                    />
                  </button>
                </h2>
              )}
              {open && (
                <ul
                  aria-labelledby={collapsed ? undefined : titleId}
                  aria-label={collapsed ? t(group.label) : undefined}
                  className="space-y-1"
                >
                  {items.map((item) => {
                    const isActive = pathname === item.href || pathname.startsWith(item.href + "/");
                    const Icon = item.icon;
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          {...intent(item.href)}
                          title={collapsed ? t(item.label) : undefined}
                          aria-current={isActive ? "page" : undefined}
                          onClick={onNavigate}
                          className={cn(
                            itemClass(item.href),
                            "relative flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] transition-colors",
                            isActive
                              ? "bg-surface font-medium text-text shadow-xs ring-1 ring-border"
                              : "text-muted-foreground hover:bg-neutral-200/50 hover:text-text dark:hover:bg-neutral-800/60",
                            collapsed && "justify-center px-2",
                          )}
                        >
                          <Icon size={18} weight={isActive ? "fill" : "regular"} aria-hidden />
                          {!collapsed && <span className="truncate">{t(item.label)}</span>}
                          {item.healthDot && (
                            <ConnectionHealthDot
                              className={cn(collapsed ? "absolute top-1.5 right-1.5" : "ml-auto")}
                            />
                          )}
                          {item.contador === "casos" && <CaseCounter compacto={collapsed} />}
                          {item.contador === "fila" && <QueueCounter compacto={collapsed} />}
                          {item.contador === "tarefas" && (
                            <TaskCounter compacto={collapsed} />
                          )}
                        </Link>
                      </li>
                    );
                  })}
                  {group.hub && (
                    <li>
                      <Link
                        href={group.hub.href}
                        {...intent(group.hub.href)}
                        title={collapsed ? t(group.hub.label) : undefined}
                        aria-current={pathname === group.hub.href ? "page" : undefined}
                        onClick={onNavigate}
                        className={cn(
                          "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] transition-colors",
                          pathname === group.hub.href
                            ? "bg-surface font-medium text-text shadow-xs ring-1 ring-border"
                            : "text-muted-foreground hover:bg-neutral-200/50 hover:text-text dark:hover:bg-neutral-800/60",
                          collapsed && "justify-center px-2",
                        )}
                      >
                        <ArrowRight size={18} aria-hidden />
                        {!collapsed && <span className="truncate">{t(group.hub.label)}</span>}
                      </Link>
                    </li>
                  )}
                </ul>
              )}
            </div>
          );
        })}
      </nav>
      <div className={cn("border-t px-2 py-1 nav-grupo", groupClass(FOOTER_GROUP))}>
        {footer && (
          <Link
            href={footer.href}
            {...intent(footer.href)}
            title={collapsed ? t(footer.label) : undefined}
            aria-current={pathname.startsWith(footer.href) ? "page" : undefined}
            onClick={onNavigate}
            className={cn(
              "mb-0.5 flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] transition-colors",
              itemClass(footer.href),
              pathname.startsWith(footer.href)
                ? "bg-surface font-medium text-text shadow-xs ring-1 ring-border"
                : "text-muted-foreground hover:bg-neutral-200/50 hover:text-text dark:hover:bg-neutral-800/60",
              collapsed && "justify-center px-2",
            )}
          >
            <Gear size={18} aria-hidden />
            {!collapsed && <span className="truncate">{t(footer.label)}</span>}
          </Link>
        )}
        {help && (
          <Link
            href={help.href}
            {...intent(help.href)}
            title={collapsed ? t(help.label) : undefined}
            aria-current={pathname.startsWith(help.href) ? "page" : undefined}
            onClick={onNavigate}
            className={cn(
              "mb-0.5 flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13.5px] transition-colors",
              itemClass(help.href),
              pathname.startsWith(help.href)
                ? "bg-surface font-medium text-text shadow-xs ring-1 ring-border"
                : "text-muted-foreground hover:bg-neutral-200/50 hover:text-text dark:hover:bg-neutral-800/60",
              collapsed && "justify-center px-2",
            )}
          >
            <BookOpen size={18} aria-hidden />
            {!collapsed && <span className="truncate">{t(help.label)}</span>}
          </Link>
        )}
        <VersionFooter collapsed={collapsed} onNavigate={onNavigate} />
      </div>
    </>
  );
}

function ButtonOfCollapse({
  collapsed,
  isPending,
  onClick,
  soIcone: onlyIcon = false,
}: {
  collapsed: boolean;
  isPending: boolean;
  onClick: () => void;
  soIcone?: boolean;
}) {
  const t = useT();
  const labelLocal = collapsed ? t("Expand sidebar") : t("Collapse sidebar");
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isPending}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-neutral-200/50 hover:text-text dark:hover:bg-neutral-800/60",
        (collapsed || onlyIcon) && "justify-center px-2",
      )}
      aria-label={labelLocal}
      title={collapsed || onlyIcon ? labelLocal : undefined}
    >
      {collapsed ? (
        <CaretDoubleRight size={14} aria-hidden />
      ) : (
        <CaretDoubleLeft size={14} aria-hidden />
      )}
      {!collapsed && !onlyIcon && <span>{t("Collapse")}</span>}
    </button>
  );
}

export function Sidebar({ collapsed }: { collapsed: boolean }) {
  return (
    <aside
      className={cn(
        "sticky top-[var(--faixas-de-cima,0px)] z-30 flex h-[calc(100dvh-var(--faixas-de-cima,0px))] shrink-0 flex-col border-r border-border bg-surface-elevated/60 transition-[width] duration-base",
        collapsed ? "w-16" : "w-60",
      )}
    >
      <SidebarContent collapsed={collapsed} />
    </aside>
  );
}
