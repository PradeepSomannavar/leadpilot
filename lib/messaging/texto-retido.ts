import { PAPEIS_HUMANOS, type Role } from "@/lib/auth/types";




export const CHAVE_DO_TEXTO_RETIDO = "texto_retido";


export const PREVIA_DA_APAGADA_PELO_CONTATO = "Message deleted by the contact";


export const CAMPO_TEXTO_RETIDO = "texto_retido";


export const PERFIS_AUTORIZAVEIS: readonly Role[] = PAPEIS_HUMANOS;

/**
 * Os perfis autorizados daquela organização. Ausente, `null`, formato errado ou
 * papel desconhecido → lista VAZIA (ou só os valores válidos que sobraram).
 */
export function perfisDoTextoRetido(settings: unknown): Role[] {
  if (!settings || typeof settings !== "object") return [];
  const block = (settings as Record<string, unknown>)[CHAVE_DO_TEXTO_RETIDO];
  if (!block || typeof block !== "object") return [];
  const profiles = (block as Record<string, unknown>).perfis;
  if (!Array.isArray(profiles)) return [];

  const valid: Role[] = [];
  for (const item of profiles) {
    if (typeof item !== "string") continue;


    const roleLocal = PAPEIS_HUMANOS.find((p) => p === item);
    if (roleLocal && !valid.includes(roleLocal)) valid.push(roleLocal);
  }
  return valid;
}

/** Este perfil, NESTA organização, pode ver o texto retido? */
export function podeVerTextoRetido(settings: unknown, role: string | null | undefined): boolean {
  if (!role) return false;
  return perfisDoTextoRetido(settings).some((profile) => profile === role);
}


export function blocoDoTextoRetido(profiles: readonly Role[]): Record<string, unknown> {
  return { perfis: [...profiles] };
}

type MessageMaskable = {
  direction?: string | null;
  revoked_at?: string | null;
  body?: string | null;
  media_derived_text?: string | null;
};


export function mascararTextoRetido<T extends MessageMaskable>(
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
  if (retained) masked[CAMPO_TEXTO_RETIDO] = true;
  return masked;
}
