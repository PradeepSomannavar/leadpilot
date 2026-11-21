/** Qual opção da fonte exige assinatura configurada, e está sendo ligada sem ela. */
export type OpcaoQueExigeAssinatura = "ai" | "update_lead" | "reuse_lead";

export function opcaoSemAssinatura(
  atual: {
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
  // `secret: null` REMOVE a assinatura da fonte; ausente mantém a que existe.
  // `patch.secret === undefined ? atual :
  const assinatura =
    patch.secret === undefined ? Boolean(atual.secret_encrypted) : Boolean(patch.secret);
  if (assinatura) return null;

  const ia = patch.authorize_ai_on_capture ?? atual.authorize_ai_on_capture;
  if (ia) return "ai";

  const atualiza =
    patch.update_existing_lead_on_capture ?? atual.update_existing_lead_on_capture ?? false;
  if (atualiza) return "update_lead";

  const reusa = patch.reuse_open_lead_on_capture ?? atual.reuse_open_lead_on_capture ?? false;
  if (reusa) return "reuse_lead";

  return null;
}

/**
 * A pergunta booleana de sempre — usada por quem só quer saber se HÁ uma opção
 * ligando sem assinatura. A rota usa `opcaoSemAssinatura` para dizer QUAL.
 */
export function assinaturaObrigatoriaAusente(
  atual: {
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
  return opcaoSemAssinatura(atual, patch) !== null;
}
