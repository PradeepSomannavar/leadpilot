"use client";
import { useMemo } from "react";

import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { NAV_GROUPS, searchable } from "@/lib/navigation/registry";
import { PaletaDeDestinos } from "@/components/shell/PaletaDeDestinos";

/** Paleta de navegação (⌘K) do APP DO TENANT. */
export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const { user, activeOrg } = useAuth();

  const visiveis = useMemo(
    () =>
      searchable(
        user.is_platform_admin && !user.support,
        activeOrg?.role ?? null,
        activeOrg?.interface_settings,
        activeOrg?.modulos_ligados ?? [],
        activeOrg?.capacidades_ligadas ?? [],
      ),
    [
      user.is_platform_admin,
      user.support,
      activeOrg?.role,
      activeOrg?.interface_settings,
      activeOrg?.modulos_ligados,
      activeOrg?.capacidades_ligadas,
    ],
  );

  return (
    <PaletaDeDestinos
      open={open}
      onOpenChange={onOpenChange}
      destinos={visiveis}
      grupos={NAV_GROUPS}
      titulo={t("Search screens")}
      rotuloLista={t("Screens")}
      placeholder={t(
        "Search by name, purpose, or function (e.g.: leads, calendar, prompt, whatsapp)...",
      )}
    />
  );
}
