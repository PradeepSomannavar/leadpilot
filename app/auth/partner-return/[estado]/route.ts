import { respostaDePonte } from "@/lib/auth/ponte-de-volta";
import { marcaDaSaida } from "@/lib/branding/saida";
import { FORMATO_DO_ESTADO } from "@/lib/channels/estado-da-volta";

/** A VOLTA da página de cadastro do provedor parceiro (conexão por um clique). */
const BASE = "/app/connections?aba=parceiro";
const ID = /^[a-f0-9]{24}$/;
const CODIGO = /^[a-z_]{1,60}$/;

function destino(estado: string, params: URLSearchParams): string {
  if (!FORMATO_DO_ESTADO.test(estado)) return BASE;
  const q = new URLSearchParams({ parceiro_estado: estado });
  const erro = params.get("error");
  const conta = params.get("accountId");
  const perfil = params.get("profileId");
  if (erro !== null) {
    q.set("parceiro_erro", erro && CODIGO.test(erro) ? erro : "whatsapp_error");
  } else if (conta && ID.test(conta) && perfil && ID.test(perfil)) {
    q.set("parceiro_conta", conta);
    q.set("parceiro_perfil", perfil);
  } else {
    return BASE;
  }
  return `${BASE}&${q.toString()}`;
}

export async function GET(request: Request, { params }: { params: Promise<{ estado: string }> }) {
  const { estado } = await params;
  const alvo = destino(estado, new URL(request.url).searchParams);
  const marca = await marcaDaSaida(null);
  return respostaDePonte(alvo, marca.nome, "Going back to your connections…");
}
