/** COMO SE CHAMA, EM PORTUGUÊS, O ESTADO DE UM CANAL. */

/** Os cinco estados que `channel_sessions_status_check` aceita. Medido no banco: */
export const ESTADOS_DO_CANAL = [
  "STARTING",
  "SCAN_QR_CODE",
  "WORKING",
  "STOPPED",
  "FAILED",
] as const;

export type EstadoDoCanal = (typeof ESTADOS_DO_CANAL)[number];

/** A cor que a tela usa. Mesmos nomes que os badges do produto já esperam. */
export type TomDoEstado = "success" | "warning" | "error" | "neutral";

export interface LeituraDoEstado {
  /** Curto, para caber num badge ou numa opção de lista. */
  rotulo: string;
  tom: TomDoEstado;
  /** O canal consegue receber e enviar mensagem AGORA? */
  utilizavel: boolean;
}

const LEITURA: Record<EstadoDoCanal, LeituraDoEstado> = {
  WORKING: { rotulo: "Connected", tom: "success", utilizavel: true },
  SCAN_QR_CODE: { rotulo: "Scan the QR code", tom: "warning", utilizavel: false },
  STARTING: { rotulo: "Connecting…", tom: "warning", utilizavel: false },
  STOPPED: { rotulo: "Stopped", tom: "error", utilizavel: false },
  FAILED: { rotulo: "Dropped", tom: "error", utilizavel: false },
};

/**
 * O DESCONHECIDO EXISTE E É HONESTO. O CHECK garante os cinco no banco, mas isto
 * também lê estado que veio da API do transporte, e essa não tem contrato com o …
 */
const DESCONHECIDO: LeituraDoEstado = {
  rotulo: "Unknown status",
  tom: "neutral",
  utilizavel: false,
};

export function ehEstadoDoCanal(v: unknown): v is EstadoDoCanal {
  return typeof v === "string" && (ESTADOS_DO_CANAL as readonly string[]).includes(v);
}

export function lerEstadoDoCanal(status: string | null | undefined): LeituraDoEstado {
  return ehEstadoDoCanal(status) ? LEITURA[status] : DESCONHECIDO;
}

/** Só o rótulo — o caso mais comum na tela. */
export function rotuloDoEstadoDoCanal(
  status: string | null | undefined,
  t: (texto: string) => string = (texto) => texto,
): string {
  return t(lerEstadoDoCanal(status).rotulo);
}

/** O nome do canal para quem o LÊ, com o último degrau honesto. */
export function nomeDoCanal(
  c: {
    display_name?: string | null;
    phone_number?: string | null;
  },
  t: (texto: string) => string = (texto) => texto,
): string {
  const apelido = (c.display_name ?? "").trim();
  if (apelido) return apelido;
  const telefone = (c.phone_number ?? "").trim();
  if (telefone) return telefone;
  return t("Unnamed number");
}

/** O rótulo do canal NAS TELAS DE CONVERSA — lista e cabeçalho do inbox (#2383). */
export function rotuloDoCanalDaConversa(
  canal: { display_name?: string | null; phone_number?: string | null } | null | undefined,
  t: (texto: string) => string = (texto) => texto,
): string | null {
  if (!canal) return null;
  const temApelido = Boolean(canal.display_name?.trim());
  const temNumero = Boolean(canal.phone_number?.trim());
  return temApelido || temNumero ? nomeDoCanal(canal, t) : null;
}
