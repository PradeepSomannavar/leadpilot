import { toast } from "sonner";

export interface ResultadoDaTransicao {
  data?: { changed?: boolean; motivo?: string };
}

export function avisarSeNadaMudou(response: ResultadoDaTransicao | undefined, t: (text: string) => string): boolean {
  if (response?.data?.changed !== false) return false;
  toast.info(t("Nothing changed"), { description: readableReason(response.data.motivo, t) });
  return true;
}

function readableReason(reason: string | undefined, t: (text: string) => string): string | undefined {
  switch (reason) {
    case "ja_suspensa":
      return t("This company was already suspended.");
    case "org_encerrada":
      return t("This company was closed or anonymized and no longer operates.");
    case "nao_suspensa":
      return t("This company was not suspended.");
    case "suspensao_de_cobranca":
      return t("This suspension is for non-payment. Use Grant extension or Make exempt.");
    default:
      return undefined;
  }
}
