"use client";
import { cn } from "@/lib/utils";
import {
  useChannelSessions,
  deriveOverallHealth,
  type ConnectionHealth,
} from "@/hooks/channels/useChannelSessions";
import { useT } from "@/hooks/i18n/useT";

const DOT_COLOR: Record<ConnectionHealth, string> = {
  connected: "bg-success",
  connecting: "bg-warning",
  down: "bg-error",
  none: "bg-muted-foreground/40",
  unknown: "bg-muted-foreground/40",
};

const DOT_LABEL: Record<ConnectionHealth, string> = {
  connected: "All active connections",
  connecting: "Connecting…",
  down: "A connection dropped",
  none: "No connections",
  unknown: "Couldn't check the connections",
};

export function ConnectionHealthDot({ className }: { className?: string }) {
  const t = useT();
  const { data, isError } = useChannelSessions({ refetchInterval: 30_000 });
  const health = isError ? "unknown" : deriveOverallHealth(data);
  return (
    <span
      className={cn(
        "inline-block h-2 w-2 shrink-0 rounded-full",
        DOT_COLOR[health],
        health === "down" && "animate-pulse",
        className,
      )}
      title={t(DOT_LABEL[health])}
      aria-label={t(DOT_LABEL[health])}
    />
  );
}
