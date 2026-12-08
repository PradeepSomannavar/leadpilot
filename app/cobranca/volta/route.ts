import { bridgeResponse } from "@/lib/auth/ponte-de-volta";
import { outputBranding } from "@/lib/branding/saida";
import { callbackDestination } from "@/lib/cobranca/url";

/**
 * A volta do provedor de pagamento (checkout, cancelamento do checkout, portal
 * de "Gerenciar pagamento").
 */
export async function GET(request: Request) {
  const destino = callbackDestination(new URL(request.url).searchParams);
  const marca = await outputBranding(null);
  return bridgeResponse(destino, marca.nome, "Going back to your plan…");
}
