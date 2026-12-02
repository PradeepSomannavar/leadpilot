export type OpcaoQueExigeAssinatura = "ai" | "update_lead" | "reuse_lead";

export function opcaoSemAssinatura(
  current: {
    authorize_ai_on_capture: boolean;
    update_existing_lead_on_capture?: boolean | null;
    reuse_open_lead_on_capture?: boolean | null;
    secret_encrypted: unknown;
  },
  patch: {
    authorize_ai_on_capture?: boolean;
    update_existing_lead_on_capture?: boolean;
    reuse_open_lead_on_capture?: boolean;
    secret?: string | null;
  },
): OpcaoQueExigeAssinatura | null {
  const subscription =
    patch.secret === undefined ? Boolean(current.secret_encrypted) : Boolean(patch.secret);
  if (subscription) return null;

  const ai = patch.authorize_ai_on_capture ?? current.authorize_ai_on_capture;
  if (ai) return "ai";

  const updates =
    patch.update_existing_lead_on_capture ?? current.update_existing_lead_on_capture ?? false;
  if (updates) return "update_lead";

  const reuses = patch.reuse_open_lead_on_capture ?? current.reuse_open_lead_on_capture ?? false;
  if (reuses) return "reuse_lead";

  return null;
}

export function assinaturaObrigatoriaAusente(
  currentLocal: {
    authorize_ai_on_capture: boolean;
    update_existing_lead_on_capture?: boolean | null;
    reuse_open_lead_on_capture?: boolean | null;
    secret_encrypted: unknown;
  },
  patch: {
    authorize_ai_on_capture?: boolean;
    update_existing_lead_on_capture?: boolean;
    reuse_open_lead_on_capture?: boolean;
    secret?: string | null;
  },
): boolean {
  return opcaoSemAssinatura(currentLocal, patch) !== null;
}
