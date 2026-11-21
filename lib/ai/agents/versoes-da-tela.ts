/** QUAL VERSÃO O EDITOR DO AGENTE ABRE — e por que a resposta óbvia estava errada. */

/** O mínimo que a decisão precisa de uma versão. */
export interface VersaoParaEscolha {
  id: string;
  version_number: number;
  status: string;
}

export interface VersoesDaTela<T extends VersaoParaEscolha> {
  /** Rascunho VIGENTE (mais novo que a publicada). `null` quando não há. */
  draft: T | null;
  /** A versão publicada — a que responde no WhatsApp. */
  published: T | null;
  /**
   * De onde o formulário se hidrata. Cai para a última versão existente quando
   * não há rascunho nem publicada, para o prompt não "sumir" num agente pausado.
   */
  base: T | null;
  /**
   * Havia um rascunho, mas ele é anterior à publicada — a tela deve dizer isso
   * em vez de escondê-lo, senão o autor não entende por que o botão sumiu.
   */
  draftObsoleto: T | null;
}

function maisNova<T extends VersaoParaEscolha>(versoes: readonly T[]): T | null {
  return versoes.reduce<T | null>(
    (a, b) => (a !== null && a.version_number > b.version_number ? a : b),
    null,
  );
}

export function escolherVersoesDaTela<T extends VersaoParaEscolha>(
  versoes: readonly T[],
  /**
   * `ai_agents.published_version_id` — o ponteiro, que é a fonte da verdade do
   * RUNTIME (`agent-config.ts` faz `join … on v.id = a.published_version_id`).
   */
  publishedVersionId?: string | null,
): VersoesDaTela<T> {
  const published =
    publishedVersionId !== undefined
      ? (versoes.find((v) => v.id === publishedVersionId) ?? null)
      : (versoes.find((v) => v.status === "published") ?? null);
  const rascunho = maisNova(versoes.filter((v) => v.status === "draft"));

  // Rascunho anterior à publicada foi superado por ela: não abre, não publica.
  const obsoleto =
    rascunho !== null && published !== null && rascunho.version_number < published.version_number;

  const draft = obsoleto ? null : rascunho;
  const base = draft ?? published ?? maisNova(versoes);

  return { draft, published, base, draftObsoleto: obsoleto ? rascunho : null };
}
