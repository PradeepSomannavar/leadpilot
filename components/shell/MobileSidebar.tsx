"use client";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useT } from "@/hooks/i18n/useT";
import { SidebarContent } from "@/components/shell/Sidebar";
import { DotsThree, List } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

export function GavetaDeNavegacao({ comoAba: asTab = false }: { comoAba?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size={asTab ? undefined : "icon"}
          className={cn(
            asTab
              ?
                "flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 py-1 text-muted-foreground"
              :
                "h-11 w-11 md:hidden",
          )}
          aria-label={asTab ? undefined : t("Open navigation")}
        >
          {asTab ? <DotsThree size={22} aria-hidden /> : <List size={22} aria-hidden />}
          {asTab ? (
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

export function MobileSidebar() {
  return <GavetaDeNavegacao />;
}
