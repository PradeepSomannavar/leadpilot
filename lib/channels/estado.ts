
export const CHANNEL_STATES = [
  "STARTING",
  "SCAN_QR_CODE",
  "WORKING",
  "STOPPED",
  "FAILED",
] as const;

export type ChannelState = (typeof CHANNEL_STATES)[number];

export type StateTone = "success" | "warning" | "error" | "neutral";

export interface StateRead {
  rotulo: string;
  tom: StateTone;
  utilizavel: boolean;
}

const READ: Record<ChannelState, StateRead> = {
  WORKING: { rotulo: "Connected", tom: "success", utilizavel: true },
  SCAN_QR_CODE: { rotulo: "Scan the QR code", tom: "warning", utilizavel: false },
  STARTING: { rotulo: "Connecting…", tom: "warning", utilizavel: false },
  STOPPED: { rotulo: "Stopped", tom: "error", utilizavel: false },
  FAILED: { rotulo: "Dropped", tom: "error", utilizavel: false },
};

const UNKNOWN: StateRead = {
  rotulo: "Unknown status",
  tom: "neutral",
  utilizavel: false,
};

export function isChannelState(v: unknown): v is ChannelState {
  return typeof v === "string" && (CHANNEL_STATES as readonly string[]).includes(v);
}

export function readChannelState(status: string | null | undefined): StateRead {
  return isChannelState(status) ? READ[status] : UNKNOWN;
}

export function channelStateLabel(
  status: string | null | undefined,
  t: (text: string) => string = (textLocal) => textLocal,
): string {
  return t(readChannelState(status).rotulo);
}

export function channelName(
  c: {
    display_name?: string | null;
    phone_number?: string | null;
  },
  t: (textLocal2: string) => string = (textLocal3) => textLocal3,
): string {
  const nickname = (c.display_name ?? "").trim();
  if (nickname) return nickname;
  const phone = (c.phone_number ?? "").trim();
  if (phone) return phone;
  return t("Unnamed number");
}

export function conversationChannelLabel(
  channel: { display_name?: string | null; phone_number?: string | null } | null | undefined,
  t: (textLocal4: string) => string = (textLocal5) => textLocal5,
): string | null {
  if (!channel) return null;
  const hasNickname = Boolean(channel.display_name?.trim());
  const hasNumber = Boolean(channel.phone_number?.trim());
  return hasNickname || hasNumber ? channelName(channel, t) : null;
}
