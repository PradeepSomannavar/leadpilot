/** O que EU acabei de mudar — para o card não pulsar na minha própria ação. */
interface Marca {
  /** Quantas mutações minhas estão em voo sobre este lead. */
  emVoo: number;
  /** Quando a mutação mais recente começou (base do fallback). */
  aberta: number;
  /** Quando a ÚLTIMA em voo assentou, ou null se ainda há alguma. */
  assentada: number | null;
}

const ECOS = new Map<string, Marca>();

/** Folga depois que a mutação assenta, para o último evento da cascata chegar. */
const FOLGA_MS = 1_000;

/**
 * Rede de segurança para a mutação que NUNCA assenta (aba suspensa, rede caída,
 * `onSettled` que não roda).
 */
const FALLBACK_MS = 4_000;

/** A ação começou (chamado antes de o evento voltar pelo realtime). */
export function marcarEcoLocal(leadId: string, agora = Date.now()): void {
  const marca = ECOS.get(leadId);
  if (marca) {
    // Segunda ação sobre o MESMO card antes de a primeira assentar —
    // reposicionar duas vezes seguidas é gesto comum.
    marca.emVoo += 1;
    marca.aberta = agora;
    marca.assentada = null;
    return;
  }
  ECOS.set(leadId, { emVoo: 1, aberta: agora, assentada: null });
}

/** A ação assentou (`onSettled`): a marca ainda vale por `FOLGA_MS`. */
export function liberarEcoLocal(leadId: string, agora = Date.now()): void {
  const marca = ECOS.get(leadId);
  if (!marca) return;
  marca.emVoo -= 1;
  if (marca.emVoo > 0) return;
  marca.emVoo = 0;
  marca.assentada = agora;
}

/** Este evento é eco da minha própria ação? */
export function ehEcoLocal(leadId: string, agora = Date.now()): boolean {
  const marca = ECOS.get(leadId);
  if (!marca) return false;

  const vencida =
    marca.assentada === null
      ? agora - marca.aberta > FALLBACK_MS
      : agora - marca.assentada > FOLGA_MS;

  if (vencida) {
    ECOS.delete(leadId); // marca velha é lixo; o próximo evento pulsa.
    return false;
  }
  return true;
}

/** Só para testes: zera o estado de módulo. */
export function limparEcosLocais(): void {
  ECOS.clear();
}
