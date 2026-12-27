import { bridgeResponse } from "@/lib/auth/return-bridge";
import { outputBranding } from "@/lib/branding/exit";
import { STATE_FORMAT } from "@/lib/channels/return-state";

const BASE = "/app/connections?aba=parceiro";
const ID = /^[a-f0-9]{24}$/;
const CODIGO = /^[a-z_]{1,60}$/;

function destino(estado: string, params: URLSearchParams): string {
  if (!STATE_FORMAT.test(estado)) return BASE;
  const q = new URLSearchParams({ parceiro_estado: estado });
  const erro = params.get("error");
  const conta = params.get("accountId");
  const perfil = params.get("profileId");
  if (erro !== null) {
    q.set("partner_error", erro && CODIGO.test(erro) ? erro : "whatsapp_error");
  } else if (conta && ID.test(conta) && perfil && ID.test(perfil)) {
    q.set("partner_account", conta);
    q.set("partner_profile", perfil);
  } else {
    return BASE;
  }
  return `${BASE}&${q.toString()}`;
}

export async function GET(request: Request, { params }: { params: Promise<{ estado: string }> }) {
  const { estado } = await params;
  const alvo = destino(estado, new URL(request.url).searchParams);
  const marca = await outputBranding(null);
  return bridgeResponse(alvo, marca.nome, "Going back to your connections…");
}
