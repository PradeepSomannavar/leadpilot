"use client";
import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { PlatformModeBanner } from "./PlatformModeBanner";
import { MissingSmtpNotice } from "./NoticeWithoutSmtp";
import { AdminSidebar } from "./AdminSidebar";
import { AdminSearch } from "./AdminSearch";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { List } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";
import type { OptionalModule } from "@/lib/installation/modulos";

interface AdminShellProps {
  userEmail: string;
  /** Repassado ao menu: entradas de módulo só aparecem com ele ligado. */
  modulosLigados?: readonly OptionalModule[];
  /** A instalação está SEM SMTP (lido uma vez em `app/admin/(protected)/layout.tsx`). */
  semSmtp?: boolean;
  children: ReactNode;
}

/**
 * Shell for /admin/*. Renders the cross-tenant banner (sticky top), platform
 * sidebar, and main content area.
 */
export function AdminShell({
  userEmail,
  modulosLigados = [],
  semSmtp = false,
  children,
}: AdminShellProps) {
  const t = useT();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // Mesmo padrão de `app/app/_components/AppShell.tsx`: ajuste de estado
  // durante o render, não em `useEffect` (ver comentário lá).
  const pathname = usePathname();
  const [ultimoPathname, setUltimoPathname] = useState(pathname);
  if (pathname !== ultimoPathname) {
    setUltimoPathname(pathname);
    setMobileNavOpen(false);
  }

  return (
    <TooltipProvider>
      <div className="flex min-h-screen w-full flex-col bg-background">
        <PlatformModeBanner />
        {/* Logo abaixo da tarja do modo plataforma: as duas são o topo
            persistente deste painel — ver a medição de largura em
            `PlatformModeBanner.tsx` e a decisão de lugar em `AvisoSemSmtp.tsx`. */}
        {semSmtp ? <MissingSmtpNotice /> : null}
        <div className="flex flex-1">
          <AdminSidebar userEmail={userEmail} modulosLigados={modulosLigados} />
          <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
            <SheetContent side="left" className="w-72 max-w-[85vw] gap-0 p-0 lg:hidden">
              <SheetTitle className="sr-only">{t("Navigation menu")}</SheetTitle>
              <AdminSidebar userEmail={userEmail} variant="mobile" modulosLigados={modulosLigados} />
            </SheetContent>
          </Sheet>
          <div className="flex min-w-0 flex-1 flex-col">
            {/* Barra do topo do painel. Nasceu só para carregar o hambúrguer
                abaixo de `lg`, onde a sidebar fixa não está mais no DOM; agora
                carrega também a BUSCA (⌘K), que é o que o painel não tinha e o
                app do tenant já tinha. Ela existe nos dois tamanhos: no desktop
                a busca fica à direita e o hambúrguer some. */}
            <header className="flex h-14 items-center gap-2 border-b bg-background px-3">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="shrink-0 lg:hidden"
                onClick={() => setMobileNavOpen(true)}
                aria-label={t("Open navigation menu")}
              >
                <List size={20} aria-hidden />
              </Button>
              <span className="text-sm font-semibold tracking-tight lg:hidden">
                {t("Platform Admin")}
              </span>
              <div className="ml-auto">
                <AdminSearch modulosLigados={modulosLigados} />
              </div>
            </header>
            {/* `overflow-x-hidden` como rede de segurança — mesmo motivo do
                `AppShell` (ver comentário lá): se algo estourar a largura, a
                PÁGINA não rola de lado; quem precisa de scroll horizontal é
                o componente específico, contido nele mesmo. */}
            <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6">{children}</main>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}
