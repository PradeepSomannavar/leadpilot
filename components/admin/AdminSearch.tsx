"use client";
import { useState } from "react";
import { useHotkeys } from "react-hotkeys-hook";
import { MagnifyingGlass } from "@/lib/ui/icons";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { AdminCommandPalette } from "./AdminCommandPalette";
import type { OptionalModule } from "@/lib/installation/modules";

export function AdminSearch({
  modulosLigados = [],
}: {
  modulosLigados?: readonly OptionalModule[];
}) {
  const t = useT();
  const [open, setOpen] = useState(false);

  useHotkeys("mod+k", () => setOpen(true), { preventDefault: true, enableOnFormTags: true });

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="gap-2 text-muted-foreground"
        onClick={() => setOpen(true)}
        aria-label={t("Search installation screens")}
      >
        <MagnifyingGlass size={14} aria-hidden />
        <span className="max-lg:sr-only">{t("Search...")}</span>
        <kbd className="ml-2 hidden rounded-md border bg-muted px-1.5 py-0.5 text-[10px] lg:inline">
          ⌘K
        </kbd>
      </Button>
      <AdminCommandPalette open={open} onOpenChange={setOpen} modulosLigados={modulosLigados} />
    </>
  );
}
