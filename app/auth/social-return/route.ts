import { outputBranding } from "@/lib/branding/saida";
import { bridgeResponse } from "@/lib/auth/ponte-de-volta";

// Uma navegação externa de OAuth omite cookies de sessão sob SameSite=Strict.
const BASE = "/app/connections?aba=sociais";

function destino(params: URLSearchParams): string {
  if (params.has("error")) return `${BASE}&error=1`;
  if (params.has("connected")) return `${BASE}&connected=1`;
  return BASE;
}

export async function GET(request: Request) {
  const target = destino(new URL(request.url).searchParams);
  const marca = await outputBranding(null);
  return bridgeResponse(target, marca.nome, "Going back to your connections…");
}
