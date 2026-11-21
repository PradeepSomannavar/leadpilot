"use client";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useT } from "@/hooks/i18n/useT";
import { SidebarContent } from "@/components/shell/Sidebar";
import { DotsThree, List } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

/** A gaveta de navegação do celular. */
export function GavetaDeNavegacao({ comoAba = false }: { comoAba?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size={comoAba ? undefined : "icon"}
          className={cn(
            comoAba
              ? // Como aba: ocupa a vaga inteira na fila do rodapé, ícone em
                // cima e rótulo embaixo, igual às outras quatro.
                "flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 py-1 text-muted-foreground"
              : // Como hambúrguer: 44px de alvo, e só no celular — acima de `md`
                // a barra lateral já está na tela.
                "h-11 w-11 md:hidden",
          )}
          // Como aba, o nome acessível é o rótulo visível "Mais".
          aria-label={comoAba ? undefined : t("Open navigation")}
        >
          {comoAba ? <DotsThree size={22} aria-hidden /> : <List size={22} aria-hidden />}
          {comoAba ? (
            <span className="w-full truncate text-center text-[10px] leading-tight">
              {t("More")}
            </span>
          ) : null}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="left"
        className="flex w-72 max-w-[calc(100vw-2rem)] flex-col gap-0 p-0 sm:max-w-xs [&_a]:min-h-11 [&_h2>button]:min-h-11"
      >
        <SheetTitle className="sr-only">{t("Main navigation")}</SheetTitle>
        <SidebarContent
          collapsed={false}
          showCollapseControl={false}
          onNavigate={() => setOpen(false)}
        />
      </SheetContent>
    </Sheet>
  );
}

/** Navegação mobile do app autenticado — o hambúrguer da barra de cima. */
export function MobileSidebar() {
  return <GavetaDeNavegacao />;
}
