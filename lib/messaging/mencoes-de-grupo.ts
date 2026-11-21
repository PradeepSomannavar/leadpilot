/** As MENÇÕES de uma mensagem de grupo (`messages.metadata.mentions`). */
import { remetenteDeGrupoSchema, type RemetenteDeGrupo } from "@/lib/messaging/remetente-de-grupo";

/**
 * A chave em `messages.metadata`. `mentions` (e não `mencoes`) porque é o nome
 * que o autor da issue leu no banco e o que uma consulta manual vai procurar.
 */
export const CHAVE_DAS_MENCOES = "mentions";

/**
 * O que a exibição tem de resolver: um identificador de participante dentro do
 * texto. Mesma faixa de `LID_DE_REMETENTE` (no ingest do transporte):
 */
const MENCAO_NO_TEXTO = /@(\d{5,40})/g;

/**
 * A lista de menções de uma mensagem, já validada. Item fora do contrato é
 * descartado um a um:
 */
export function lerMencoesDeGrupo(metadata: unknown): RemetenteDeGrupo[] {
  if (!metadata || typeof metadata !== "object") return [];
  const bruto = (metadata as Record<string, unknown>)[CHAVE_DAS_MENCOES];
  if (!Array.isArray(bruto)) return [];
  const mencoes: RemetenteDeGrupo[] = [];
  for (const item of bruto) {
    const r = remetenteDeGrupoSchema.safeParse(item);
    if (r.success) mencoes.push(r.data);
  }
  return mencoes;
}

/**
 * O texto que a bolha mostra: o corpo ORIGINAL com cada `@<lid>` conhecido
 * trocado por `@<nome>`. O corpo gravado não muda — esta função é de leitura.
 */
export function textoComMencoesResolvidas(
  body: string | null,
  mencoes: readonly RemetenteDeGrupo[],
): string | null {
  if (body === null || mencoes.length === 0) return body;
  const nomePorLid = new Map<string, string>();
  for (const m of mencoes) {
    if (m.lid !== null && m.name !== null && m.name !== "") nomePorLid.set(m.lid, m.name);
  }
  // Nada resolvido: devolve o MESMO texto, sem passar pelo replace (o controle
  // "sem menção sai byte a byte igual" vale também aqui).
  if (nomePorLid.size === 0) return body;
  return body.replace(MENCAO_NO_TEXTO, (trecho, lid: string) => {
    const nome = nomePorLid.get(lid);
    return nome === undefined ? trecho : `@${nome}`;
  });
}
