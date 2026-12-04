
export const MENSAGEM_DA_RECUSA_DE_ESCRITA = {
  forbidden_scope: "Your access to platform administration is read-only.",
  mfa_required: "Confirm two-step verification in this session.",
} as const;


export type CodigoDaRecusaDeEscrita = keyof typeof MENSAGEM_DA_RECUSA_DE_ESCRITA;


export type RecusaDeEscritaDeAdmin = { ok: false; error: CodigoDaRecusaDeEscrita };

export function ehRecusaDeEscrita(code: unknown): code is CodigoDaRecusaDeEscrita {
  return typeof code === "string" && Object.hasOwn(MENSAGEM_DA_RECUSA_DE_ESCRITA, code);
}


export class EscritaDePlatformAdminNegada extends Error {
  constructor(
    readonly code: CodigoDaRecusaDeEscrita,
    message: string = MENSAGEM_DA_RECUSA_DE_ESCRITA[code],
  ) {
    super(message);
    this.name = "EscritaDePlatformAdminNegada";
  }
}
