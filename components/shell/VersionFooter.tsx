"use client";
import Link from "next/link";
import { ArrowUpCircle } from "lucide-react";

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

  const label = data.current_version.replace(/^v/i, "").trim();
  const alert = data.is_owner && data.update_available;
  const newLocal = data.latest_version?.replace(/^v/i, "") ?? "";

  if (!label && !alert) return null;

  return (
    <div className="pt-1">
      {label && (
        <p
          className={cn(
            "px-2.5 py-1 font-mono text-[11px] text-text-subtle",
            collapsed && "px-0 text-center",
          )}
          title={`v${label}`}
        >
          {collapsed ? `v${label.split(".").slice(0, 2).join(".")}` : `v${label}`}
        </p>
      )}
      {alert && (
        <Link
          href="/app/settings/update"
          onClick={onNavigate}
          title={`${t("New version")} ${newLocal} ${t("available")}`}
          className={cn(
            "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-text transition-colors hover:bg-neutral-200/50 dark:hover:bg-neutral-800/60",
            collapsed && "justify-center px-2",
          )}
        >
          <ArrowUpCircle size={15} strokeWidth={1.7} aria-hidden />
          {!collapsed && (
            <span className="truncate">
              {t("New version")}
              {newLocal ? ` · ${newLocal}` : ""}
            </span>
          )}
        </Link>
      )}
    </div>
  );
}
