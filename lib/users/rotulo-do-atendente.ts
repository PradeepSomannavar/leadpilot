/** O rótulo de quem atende — UM lugar para as telas que precisam dele (#3023). */

/** A chave i18n do rótulo de quem não tem nome NEM e-mail NEM id. */
export const ROTULO_ATENDENTE_SEM_NOME = "Agent with no name";

/** A chave i18n do prefixo de quem tem id mas nenhum nome: `Atendente 7K2P`. */
export const ROTULO_ATENDENTE = "Agent";

/** O `t` do `useT()` (`lib/i18n/IdiomaProvider.tsx`): chave → texto no idioma. */
export type Tradutor = (texto: string) => string;

/** Identidade mínima que qualquer tela já tem em mãos sobre um membro. */
export interface MembroRotulavel {
  full_name?: string | null;
  email?: string | null;
  user_id?: string | null;
}

/** Texto com conteúdo, já sem espaços nas pontas; `null` para vazio/ausente. */
function comConteudo(valor: string | null | undefined): string | null {
  const limpo = valor?.trim();
  return limpo ? limpo : null;
}

/** Sufixo curto, estável e derivado do `user_id` — NUNCA um pedaço dele. */
export function sufixoDoMembro(user_id: string | null | undefined): string | null {
  const id = comConteudo(user_id);
  if (!id) return null;
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    // Multiplicação FNV (2^24 + 2^8 + 0x93) em aritmética de 32 bits.
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).toUpperCase().padStart(4, "0").slice(-4);
}

/** A régua: nome → e-mail → `Atendente <sufixo>` → `Atendente sem nome`. */
export function rotuloDoMembro(
  membro: MembroRotulavel,
  t: Tradutor = (texto) => texto,
): string {
  const nome = comConteudo(membro.full_name);
  if (nome) return nome;

  const email = comConteudo(membro.email);
  if (email) return email;

  const sufixo = sufixoDoMembro(membro.user_id);
  if (sufixo) return `${t(ROTULO_ATENDENTE)} ${sufixo}`;

  return t(ROTULO_ATENDENTE_SEM_NOME);
}

/**
 * Compatibilidade: o rótulo a partir do nome solto, como o `ReassignDialog` e o
 * `MentionMenu` já chamavam.
 */
export function rotuloDoAtendente(
  full_name: string | null | undefined,
  t: Tradutor,
): string {
  return rotuloDoMembro({ full_name }, t);
}
