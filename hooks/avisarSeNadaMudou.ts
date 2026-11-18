import { toast } from "sonner";

/** O `{changed, motivo?}` das rotas suspend/reactivate (funções da migration 0501). */
export interface ResultadoDaTransicao {
  data?: { changed?: boolean; motivo?: string };
}

/**
 * `changed:false` é 200 e NÃO é sucesso: outro admin agiu antes e a tela estava
 * velha. Mostra o motivo e devolve `true`; quem chama só comemora se `false`.
 */
export function avisarSeNadaMudou(resposta: ResultadoDaTransicao | undefined, t: (texto: string) => string): boolean {
  if (resposta?.data?.changed !== false) return false;
  toast.info(t("Nothing changed"), { description: motivoLegivel(resposta.data.motivo, t) });
  return true;
}

function motivoLegivel(motivo: string | undefined, t: (texto: string) => string): string | undefined {
  switch (motivo) {
    case "ja_suspensa":
      return t("This company was already suspended.");
    case "org_encerrada":
      return t("This company was closed or anonymized and no longer operates.");
    case "nao_suspensa":
      return t("This company was not suspended.");
    case "suspensao_de_cobranca":
      return t("This suspension is for non-payment. Use Grant extension or Make exempt.");
    default:
      // ponytail: motivo novo da função sem frase aqui cai no "Nada mudou" puro — não inventa causa.
      return undefined;
  }
}
