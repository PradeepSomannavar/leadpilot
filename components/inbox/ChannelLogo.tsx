"use client";

import { channelBrand } from "@/lib/channels/presentation";
import { channelBranding } from "@/lib/channels/channel-branding";
import { useT } from "@/hooks/i18n/useT";
import { ChatCircle } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import type { ChannelSummary } from "@/hooks/inbox/useConversationsRealtime";

export function ChannelLogo({ channel, size = 18, className }: {
  channel?: ChannelSummary | null;
  size?: number;
  className?: string;
}) {
  const t = useT();
  const brand = channelBranding(channelBrand(channel));
  const name = t(brand.rotulo);
  const Icon = brand.Icone ?? ChatCircle;
  return <span role="img" aria-label={name} title={name} style={{ color: brand.cor }} className={cn("inline-flex shrink-0 items-center justify-center", className)}>
    <Icon size={size} weight="fill" aria-hidden />
  </span>;
}
