import { respostaDePonte } from "@/lib/auth/ponte-de-volta";
import { marcaDaSaida } from "@/lib/branding/saida";
import { destinoDaVolta } from "@/lib/cobranca/url";

/**
 * A volta do provedor de pagamento (checkout, cancelamento do checkout, portal
 * de "Gerenciar pagamento").
 */
export async function GET(request: Request) {
  const destino = destinoDaVolta(new URL(request.url).searchParams);
  const marca = await marcaDaSaida(null);
  return respostaDePonte(destino, marca.nome, "Going back to your plan…");
}
