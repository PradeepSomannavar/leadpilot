
export const WRITE_REJECTION_MESSAGE = {
  forbidden_scope: "Your access to platform administration is read-only.",
  mfa_required: "Confirm two-step verification in this session.",
} as const;


export type WriteRejectionCode = keyof typeof WRITE_REJECTION_MESSAGE;


export type AdminWriteRejection = { ok: false; error: WriteRejectionCode };

export function isWriteRejection(code: unknown): code is WriteRejectionCode {
  return typeof code === "string" && Object.hasOwn(WRITE_REJECTION_MESSAGE, code);
}


export class PlatformAdminWriteDenied extends Error {
  constructor(
    readonly code: WriteRejectionCode,
    message: string = WRITE_REJECTION_MESSAGE[code],
  ) {
    super(message);
    this.name = "EscritaDePlatformAdminNegada";
  }
}
