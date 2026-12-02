
export const ROTULO_ATENDENTE_SEM_NOME = "Agent with no name";

export const ROTULO_ATENDENTE = "Agent";

export type Tradutor = (text: string) => string;

export interface MembroRotulavel {
  full_name?: string | null;
  email?: string | null;
  user_id?: string | null;
}

function withContent(value: string | null | undefined): string | null {
  const clean = value?.trim();
  return clean ? clean : null;
}

export function sufixoDoMembro(user_id: string | null | undefined): string | null {
  const id = withContent(user_id);
  if (!id) return null;
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).toUpperCase().padStart(4, "0").slice(-4);
}

export function rotuloDoMembro(
  member: MembroRotulavel,
  t: Tradutor = (textLocal) => textLocal,
): string {
  const name = withContent(member.full_name);
  if (name) return name;

  const email = withContent(member.email);
  if (email) return email;

  const suffix = sufixoDoMembro(member.user_id);
  if (suffix) return `${t(ROTULO_ATENDENTE)} ${suffix}`;

  return t(ROTULO_ATENDENTE_SEM_NOME);
}

export function rotuloDoAtendente(
  full_name: string | null | undefined,
  t: Tradutor,
): string {
  return rotuloDoMembro({ full_name }, t);
}
