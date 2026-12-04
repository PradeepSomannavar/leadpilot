import { tipoDeFalha } from "@/lib/api/retentativa";


export function textoDaFalhaDaLista(err: unknown, t: (text: string) => string): string {
  switch (tipoDeFalha(err)) {
    case "tempo_esgotado":
      return t("The conversations query timed out.");
    case "sem_conexao":
      return t("We couldn't reach the server. Check your connection.");
    case "servidor":
      return t("The server didn't respond just now.");
    case "sessao":
      return t("Your session expired. Sign in again.");
    case "permissao":
      return t("You don't have permission to see these conversations.");
    case "pedido_recusado":
      return t("The conversation list request was rejected.");
    case "desconhecida":
      return t("Error loading conversations.");
  }
}
