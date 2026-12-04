
export const ESTADOS_DO_CANAL = [
  "STARTING",
  "SCAN_QR_CODE",
  "WORKING",
  "STOPPED",
  "FAILED",
] as const;

export type EstadoDoCanal = (typeof ESTADOS_DO_CANAL)[number];

export type TomDoEstado = "success" | "warning" | "error" | "neutral";

export interface LeituraDoEstado {
  rotulo: string;
  tom: TomDoEstado;
  utilizavel: boolean;
}

const READ: Record<EstadoDoCanal, LeituraDoEstado> = {
  WORKING: { rotulo: "Connected", tom: "success", utilizavel: true },
  SCAN_QR_CODE: { rotulo: "Scan the QR code", tom: "warning", utilizavel: false },
  STARTING: { rotulo: "Connecting…", tom: "warning", utilizavel: false },
  STOPPED: { rotulo: "Stopped", tom: "error", utilizavel: false },
  FAILED: { rotulo: "Dropped", tom: "error", utilizavel: false },
};

const UNKNOWN: LeituraDoEstado = {
  rotulo: "Unknown status",
  tom: "neutral",
  utilizavel: false,
};

export function ehEstadoDoCanal(v: unknown): v is EstadoDoCanal {
  return typeof v === "string" && (ESTADOS_DO_CANAL as readonly string[]).includes(v);
}

export function lerEstadoDoCanal(status: string | null | undefined): LeituraDoEstado {
  return ehEstadoDoCanal(status) ? READ[status] : UNKNOWN;
}

export function rotuloDoEstadoDoCanal(
  status: string | null | undefined,
  t: (text: string) => string = (textLocal) => textLocal,
): string {
  return t(lerEstadoDoCanal(status).rotulo);
}

export function nomeDoCanal(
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

export function rotuloDoCanalDaConversa(
  channel: { display_name?: string | null; phone_number?: string | null } | null | undefined,
  t: (textLocal4: string) => string = (textLocal5) => textLocal5,
): string | null {
  if (!channel) return null;
  const hasNickname = Boolean(channel.display_name?.trim());
  const hasNumber = Boolean(channel.phone_number?.trim());
  return hasNickname || hasNumber ? nomeDoCanal(channel, t) : null;
}
