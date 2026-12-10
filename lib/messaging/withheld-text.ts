import { HUMAN_ROLES, type Role } from "@/lib/auth/types";




export const RETAINED_TEXT_KEY = "texto_retido";


export const CONTACT_DELETED_MESSAGE_PREVIEW = "Message deleted by the contact";


export const RETAINED_TEXT_FIELD = "texto_retido";


export const ELIGIBLE_ROLES: readonly Role[] = HUMAN_ROLES;

/**
 * Os perfis autorizados daquela organização. Ausente, `null`, formato errado ou
 * papel desconhecido → lista VAZIA (ou só os valores válidos que sobraram).
 */
export function retainedTextRoles(settings: unknown): Role[] {
  if (!settings || typeof settings !== "object") return [];
  const block = (settings as Record<string, unknown>)[RETAINED_TEXT_KEY];
  if (!block || typeof block !== "object") return [];
  const profiles = (block as Record<string, unknown>).perfis;
  if (!Array.isArray(profiles)) return [];

  const valid: Role[] = [];
  for (const item of profiles) {
    if (typeof item !== "string") continue;


    const roleLocal = HUMAN_ROLES.find((p) => p === item);
    if (roleLocal && !valid.includes(roleLocal)) valid.push(roleLocal);
  }
  return valid;
}

/** Este perfil, NESTA organização, pode ver o texto retido? */
export function canSeeRetainedText(settings: unknown, role: string | null | undefined): boolean {
  if (!role) return false;
  return retainedTextRoles(settings).some((profile) => profile === role);
}


export function retainedTextBlock(profiles: readonly Role[]): Record<string, unknown> {
  return { perfis: [...profiles] };
}

type MessageMaskable = {
  direction?: string | null;
  revoked_at?: string | null;
  body?: string | null;
  media_derived_text?: string | null;
};


export function maskRetainedText<T extends MessageMaskable>(
  message: T,
  portEnabled: boolean,
): T & { texto_retido?: boolean } {
  if (message.revoked_at == null || message.direction !== "inbound") return message;

  const retained = portEnabled && Boolean(message.body?.trim());
  const masked: T & { texto_retido?: boolean } = {
    ...message,
    body: null,
    media_derived_text: null,
  };
  if (retained) masked[RETAINED_TEXT_FIELD] = true;
  return masked;
}
