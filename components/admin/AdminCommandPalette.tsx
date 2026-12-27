"use client";
import { useMemo } from "react";

import { DestinationPalette } from "@/components/shell/DestinationPalette";
import { useT } from "@/hooks/i18n/useT";
import { ADMIN_GROUPS, destinosDoAdmin } from "@/lib/admin/navigation";
import type { OptionalModule } from "@/lib/installation/modules";

export function AdminCommandPalette({
  open,
  onOpenChange,
  modulosLigados = [],
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  modulosLigados?: readonly OptionalModule[];
}) {
  const t = useT();
  const destinos = useMemo(() => destinosDoAdmin(modulosLigados), [modulosLigados]);

  return (
    <DestinationPalette
      open={open}
      onOpenChange={onOpenChange}
      destinos={destinos}
      grupos={ADMIN_GROUPS}
      titulo={t("Search installation screens")}
      rotuloLista={t("Installation screens")}
      placeholder={t(
        "Search installation screens (e.g. credentials, smtp, modules, lgpd)...",
      )}
    />
  );
}
