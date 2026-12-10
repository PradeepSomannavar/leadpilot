"use client";


import { type CSSProperties, type ReactNode, createElement } from "react";

import { channelBranding, accessibleChannelLabel } from "@/lib/channels/channel-branding";
import { currentLanguage } from "@/lib/i18n/LanguageProvider";


export function ChannelMark({ canal: channel }: { canal?: string | null }) {
  const brand = channelBranding(channel);
  const label = accessibleChannelLabel(brand, currentLanguage());
  const Icon = brand.Icone;
  return (
    <span className="inline-flex items-center" style={{ color: brand.cor }} title={label}>
      {Icon ? <Icon size={18} weight="fill" aria-hidden /> : null}
      {}
      <span className="sr-only">{label}</span>
    </span>
  );
}


export function noticeAddresses(
  channel?: string | null,
): { icon: ReactNode; style: CSSProperties } | null {
  if (channel === undefined || channel === null) return null;
  const brand = channelBranding(channel);
  return {
    icon: createElement(ChannelMark, { canal: channel }),
    style: { borderLeft: `3px solid ${brand.cor}` },
  };
}
