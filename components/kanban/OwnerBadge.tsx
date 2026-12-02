"use client";
import { useT } from "@/hooks/i18n/useT";
import { Badge } from "@/components/ui/badge";
import type { OwnerKind } from "@/lib/types/leads";

export function ownerInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

export function OwnerBadge({
  ownerKind,
  ownerName,
  agentVersion,
  compacto: compact = false,
  foraDaEquipe: outsideOfTeam = false,
}: {
  ownerKind: OwnerKind;
  ownerName: string | null;
  agentVersion?: number | null;
  compacto?: boolean;
  foraDaEquipe?: boolean;
}) {
  const t = useT();
  if (!ownerKind) {
    return (
      <div className="flex items-center gap-1.5" aria-label={t("No owner")}>
        <span
          className={`${compact ? "h-4 w-4" : "h-6 w-6"} shrink-0 rounded-full border border-dashed border-border-strong`}
          aria-hidden
        />
        <span className={`truncate text-text-muted ${compact ? "text-[10px]" : "text-xs"}`}>
          {t("No owner")}
        </span>
      </div>
    );
  }

  const isAgent = ownerKind === "ai";
  const label = ownerName ?? t(isAgent ? "Agent" : "Owner");
  const versionSuffix = isAgent && agentVersion != null ? ` · v${agentVersion}` : "";
  const leftSuffix = !isAgent && outsideOfTeam ? ` · ${t("No longer on the team")}` : "";
  const fullLabel = `${label}${versionSuffix}${leftSuffix}`;

  return (
    <div
      className="flex items-center gap-1.5"
      aria-label={`${t("Owner")}: ${fullLabel}`}
      title={fullLabel}
    >
      <span
        className={
          isAgent
            ?
              `flex ${compact ? "h-4 w-4 text-[8px]" : "h-6 w-6 text-[10px]"} shrink-0 items-center justify-center rounded-full border border-accent bg-surface font-mono font-semibold text-accent ring-1 ring-inset ring-accent/40`
            :
              `flex ${compact ? "h-4 w-4 text-[8px]" : "h-6 w-6 text-[10px]"} shrink-0 items-center justify-center rounded-full bg-accent font-semibold text-accent-foreground`
        }
        aria-hidden
      >
        {ownerName ? ownerInitials(ownerName) : "?"}
      </span>
      <span
        className={`truncate text-text-muted ${compact ? "max-w-[7rem] text-[10px]" : "max-w-[9rem] text-xs"}`}
      >
        {`${label}${leftSuffix}`}
      </span>
    </div>
  );
}
