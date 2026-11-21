/** O RECOLHIMENTO DA BARRA DE RESPOSTAS RÁPIDAS DO INBOX (#3282). */

/** O recorte mínimo do `Storage` — o teste passa um objeto falso e segue o resto. */
export interface StorageLeve {
  getItem(chave: string): string | null;
  setItem(chave: string, valor: string): void;
  removeItem(chave: string): void;
}

/** Quantos botões a barra mostra RECOLHIDA. */
export const RECURSOS_VISIVEIS_RECOLHIDA = 6;

/** O que a barra precisa de cada item para desenhar um botão. */
interface TemId {
  id: string;
}

export interface BarraRecolhida<T> {
  /** Os botões que a barra desenha agora. */
  visiveis: T[];
  /** Quantos ficaram para trás — o N do "mais (N)". */
  restantes: number;
}

/** A lista da barra RECOLHIDA ou ABERTA, com a CONTAGEM do que sobrou. */
export function recursosVisiveis<T extends TemId>(
  recursos: readonly T[],
  aberta: boolean,
): BarraRecolhida<T> {
  if (aberta || recursos.length <= RECURSOS_VISIVEIS_RECOLHIDA) {
    return { visiveis: [...recursos], restantes: 0 };
  }
  return {
    visiveis: recursos.slice(0, RECURSOS_VISIVEIS_RECOLHIDA),
    restantes: recursos.length - RECURSOS_VISIVEIS_RECOLHIDA,
  };
}

/**
 * A CHAVE DA MEMÓRIA, por usuário. Um operador por navegador não é garantia
 * (máquina compartilhada do escritório):
 */
export function chaveDaBarra(usuarioId: string | null | undefined): string {
  return `inbox:respostas-rapidas:${usuarioId || "anon"}`;
}

/**
 * Lê o estado aberto/fechado. Ausência, valor corrompido ou tipo errado devolvem
 * `false` — RECOLHIDA, que é o padrão do produto:
 */
export function lerBarraAberta(
  storage: StorageLeve | null | undefined,
  chave: string,
): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(chave) === "aberta";
  } catch {
    return false;
  }
}

/**
 * Grava o estado. Falha silenciosa de propósito: sem permissão de `localStorage`
 * (aba anônima, quota cheia) o ajuste continua valendo NESTA sessão — a barra não …
 */
export function gravarBarraAberta(
  storage: StorageLeve | null | undefined,
  chave: string,
  aberta: boolean,
): void {
  if (!storage) return;
  try {
    storage.setItem(chave, aberta ? "aberta" : "fechada");
  } catch {
    // Sem persistência o ajuste vale nesta sessão.
  }
}

/**
 * O `localStorage` do navegador, com a guarda de `SecurityError` (a propriedade
 * LANÇA quando o navegador bloqueia armazenamento) e a de SSR (`window` não …
 */
export function armazenamentoDoNavegador(): StorageLeve | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
