"use client";
import Link from "next/link";

import { ArrowCircleUp } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";
import { useSystemVersion } from "@/hooks/system/useSystemVersion";
import { cn } from "@/lib/utils";

export function VersionFooter({
  collapsed,
  onNavigate,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const t = useT();
  const { data } = useSystemVersion();
  if (!data) return null;

  const label = data.current_version.replace(/^v/i, "");
  const customizedLocal = data.identity?.customized === true;
  const titleLocal = label
    ? `${t("Version")} ${label}${customizedLocal ? ` · ${t("Custom")}` : ""}`
    : t("Version not confirmed yet");
  const alert = data.is_owner && data.update_available;

  const installed = (
    <p
      className={cn("px-3 py-1 text-[11px] text-muted-foreground", collapsed && "px-0 text-center")}
      title={titleLocal}
    >
      {collapsed && label ? label.split(".").slice(0, 2).join(".") : titleLocal}
      {data.identity && data.identity.status !== "confirmed" && (
        <span className="block text-[10px]">{t("Execution not confirmed")}</span>
      )}
    </p>
  );
  if (!alert) return installed;

  const newLocal = data.latest_version?.replace(/^v/i, "") ?? "";
  return (
    <div>
      {installed}
      <Link
        href="/app/settings/atualizacao"
        onClick={onNavigate}
        title={`${t("New version")} ${newLocal} ${t("available")}`}
        className={cn(
          "flex items-center gap-2 rounded-md px-3 py-2 text-xs text-foreground hover:bg-accent/50",
          collapsed && "justify-center px-2",
        )}
      >
        <span className="relative flex h-2 w-2 shrink-0">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary/60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
        </span>
        {!collapsed && (
          <span className="truncate">
            {t("New version")}
            {newLocal ? ` · ${newLocal}` : ""}
          </span>
        )}
        {collapsed && <ArrowCircleUp size={16} aria-hidden />}
      </Link>
    </div>
  );
}
