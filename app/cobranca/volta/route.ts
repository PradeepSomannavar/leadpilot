import { bridgeResponse } from "@/lib/auth/return-bridge";
import { outputBranding } from "@/lib/branding/exit";
import { callbackDestination } from "@/lib/billing/url";

export async function GET(request: Request) {
  const destino = callbackDestination(new URL(request.url).searchParams);
  const marca = await outputBranding(null);
  return bridgeResponse(destino, marca.nome, "Going back to your plan…");
}
