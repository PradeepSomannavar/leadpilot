/**
 * Frases que dependem de uma contagem de organizações. Cada variante é um `t()` LITERAL: passado
 * por variável, o texto escapa do gate que exige a tradução para espanhol.
 */
type Traduzir = (texto: string) => string;
const comN = (texto: string, n: number) => texto.replace("{n}", String(n));

export function organizacoesAtivas(t: Traduzir, n: number): string {
  if (n === 0) return t("No organization has this extension active.");
  if (n === 1) return t("1 organization has this extension active.");
  return comN(t("{n} organizations have this extension active."), n);
}

/** Linha curta da Atividade recente para atualizar e desfazer. */
export function organizacoesComElaAtiva(t: Traduzir, n: number): string {
  if (n === 0) return t("no organization with it active");
  if (n === 1) return t("1 organization with it active");
  return comN(t("{n} organizations with it active"), n);
}

/** Linha curta da Atividade recente para a remoção. */
export function organizacoesDesativadas(t: Traduzir, n: number): string {
  if (n === 0) return t("no organization deactivated");
  if (n === 1) return t("1 organization deactivated");
  return comN(t("{n} organizations deactivated"), n);
}

/** Confirmação de atualizar ou trocar: quem está ativo continua ativo. */
export function continuamAtivas(t: Traduzir, n: number): string {
  if (n === 0) return t("No organization has it active now.");
  if (n === 1) {
    return t(
      "1 organization has this extension active and will keep it active, with today's configuration.",
    );
  }
  return comN(
    t(
      "{n} organizations have this extension active and will keep it active, with today's configuration.",
    ),
    n,
  );
}

/** Confirmação de remover: o que some agora. */
export function deixamDeVer(t: Traduzir, n: number): string {
  if (n === 0) {
    return t(
      "No organization has it active now; each one's configuration stays saved.",
    );
  }
  if (n === 1) {
    return t(
      "1 organization with it active stops seeing the guides now; its configuration stays saved.",
    );
  }
  return comN(
    t(
      "{n} organizations with it active stop seeing the guides now; each one's configuration stays saved.",
    ),
    n,
  );
}

/** Confirmação de reinstalar: ninguém volta a ver sozinho. */
export function usavamAntesDaRemocao(t: Traduzir, n: number): string {
  if (n === 0) return t("No organization was using it when it was removed.");
  if (n === 1) {
    return t(
      "1 organization was using it and won't see it again on its own: its administrator needs to activate it again.",
    );
  }
  return comN(
    t(
      "{n} organizations were using it, and none will see it again on its own: each one's administrator needs to activate it again.",
    ),
    n,
  );
}
