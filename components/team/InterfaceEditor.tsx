"use client";
import { useT } from "@/hooks/i18n/useT";
import { useId } from "react";
import type { Role } from "@/lib/auth/types";
import { NAV_GROUPS, type NavDestinationId } from "@/lib/navigation/catalog";
import {
  interfaceDestinations,
  isEssential,
  interfaceHasDestination,
  readInterface,
  getAllowedNavigationItems,
  type InterfaceSettings,
} from "@/lib/navigation/interface";

export function InterfaceEditor({
  value,
  onChange,
  role,
  disabled = false,
}: {
  value: InterfaceSettings;
  onChange: (value: InterfaceSettings) => void;
  role: Role;
  disabled?: boolean;
}) {
  const t = useT();
  const id = useId();
  const selected = new Set<string>(
    value.destinations ?? interfaceDestinations(value, false, role).map((d) => d.href),
  );
  const options = getAllowedNavigationItems(false, role).filter((d) => !isEssential(d, role));
  return (
    <fieldset disabled={disabled} className="space-y-3 rounded-md border p-4">
      <legend className="px-1 text-sm font-medium">{t("Interface")}</legend>
      <p className="text-xs text-muted-foreground">{t("Defines which areas appear in the navigation. Permissions are still determined by the role. Links from conversations and notifications can open authorized areas that are hidden.")}</p>
      <label htmlFor={id} className="block text-sm">{t("Interface profile")}</label>
      <select
        id={id}
        value={value.preset}
        onChange={(e) => onChange({ preset: e.target.value as InterfaceSettings["preset"] })}
        className="h-10 w-full rounded-md border bg-background px-3 text-sm max-md:min-h-11"
      >
        <option value="full">{t("Full")}</option>
        <option value="simplified">{t("Simplified")}</option>
      </select>
      <p className="text-xs text-muted-foreground">{t("Switching profiles restores your default selection. The admin still has access to profile, security, and team settings.")}</p>
      {readInterface(value).needsAdjustment && (
        <p role="status" className="text-sm">{t("The selection contains outdated areas. Check it and save again.")}</p>
      )}
      <details>
        <summary className="cursor-pointer text-sm font-medium max-md:py-3">
          {t("Customize visible areas")}{value.destinations ? t(" (custom)") : ""}
        </summary>
        <div className="mt-3 max-h-64 space-y-4 overflow-y-auto">
          {NAV_GROUPS.map((group) => {
            const items = options.filter((d) => d.group === group.id);
            if (!items.length) return null;
            return (
              <fieldset key={group.id} className="space-y-2">
                <legend className="mb-2 text-xs font-medium text-muted-foreground uppercase">
                  {t(group.label)}
                </legend>
                {items.map((d) => (
                  <label key={d.href} className="flex items-start gap-2 text-sm max-md:min-h-11 max-md:items-center">
                    <input
                      type="checkbox"
                      checked={selected.has(d.href)}
                      onChange={(e) => {
                        const next = new Set(
                          options
                            .filter((option) => selected.has(option.href))
                            .map((option) => option.href),
                        );
                        if (e.target.checked) next.add(d.href);
                        else next.delete(d.href);
                        onChange({
                          preset: value.preset,
                          destinations: [...next] as NavDestinationId[],
                        });
                      }}
                      className="md:mt-1"
                    />
                    {t(d.label)}
                  </label>
                ))}
              </fieldset>
            );
          })}
        </div>
      </details>
      {!interfaceHasDestination(value, role) || value.destinations?.length === 0 ? (
        <p role="alert" className="text-sm text-destructive">{t("Select at least one work area allowed for the role.")}</p>
      ) : null}
    </fieldset>
  );
}
