"use client";
import Link from "next/link";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { interfaceDestinations } from "@/lib/navigation/interface";

import { useAgentInbox } from "@/hooks/ai/useAgentInbox";
import { usePrefetchOnIntent } from "@/hooks/navigation/prefetchByIntent";
import { useCentralSounds } from "@/hooks/notifications/useNotificationCenterSounds";
import { useT } from "@/hooks/i18n/useT";
import { Bell } from "@/lib/ui/icons";

export function AlertsBell() {
  const { user, activeOrg } = useAuth();
  if (
    !interfaceDestinations(
      activeOrg?.interface_settings,
      user.is_platform_admin && !user.support,
      activeOrg?.role ?? null,
    ).some((d) => d.href === "/app/ai/inbox")
  )
    return null;
  return <VisibleAlertsBell />;
}
function VisibleAlertsBell() {
  const t = useT();
  const { data } = useAgentInbox("open");
  useCentralSounds(data?.items);
  const count = data?.open_count ?? 0;
  const intent = usePrefetchOnIntent();

  return (
    <Link
      href="/app/ai/inbox"
      {...intent("/app/ai/inbox")}
      aria-label={
        count > 0
          ? `${t("Notification center")} — ${count} ${t("open")}`
          : t("Notification center")
      }
      data-testid="alerts-bell"
      className="relative inline-flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:h-9 lg:w-9"
    >
      <Bell size={18} aria-hidden />
      {count > 0 ? (
        <span
          data-testid="alerts-bell-count"
          className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] leading-none font-semibold text-destructive-foreground"
        >
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  );
}
