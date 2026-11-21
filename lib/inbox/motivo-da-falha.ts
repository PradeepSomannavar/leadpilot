import {
  codigoDaPlataforma,
  FRASES_DA_PLATAFORMA,
  recusaDoEnvioDeModelo,
} from "@/lib/channels/erro-da-plataforma";
import { FRASES_DE_FALHA, fraseDaFalhaDeCanal } from "@/lib/channels/frases-de-falha";
import type { Message } from "@/lib/types/messaging";

/**
 * A frase dos códigos que NÓS gravamos com texto de tela, quando ela não está
 * em `FRASES_DE_FALHA` ou lá fala de outro contexto:
 */
const FRASES_DA_CONVERSA: Record<string, string> = {
  pre_go_live: "Automatic sending blocked by the channel's test mode.",
  pre_go_live_indisponivel: "We couldn't check the AI's access. No message was sent.",
  org_suspensa: "Automatic sending blocked: the organization is suspended.",
  channel_archived: "This number was removed from the Connections Center.",
};

/**
 * Sinais de texto CRU do transporte: URL, IP, host:porta, erro de rede do
 * Node, linha de stack e o prefixo de código que o adapter põe na frente …
 */
const SINAL_DE_TEXTO_CRU =
  /https?:\/\/|[Ff]etch failed|\bE[A-Z_]{4,}\b|\b\d{1,3}(?:\.\d{1,3}){3}\b|\b[A-Za-z][\w.-]*:\d{2,5}\b|^[a-z0-9]+_[a-z0-9_]+|\n\s+at\s/;

/**
 * O MOTIVO de uma mensagem que ficou `failed`, na frase que a pessoa lê — o
 * mesmo texto no selo "Falhou", na linha embaixo da bolha, no "Tentar de …
 */
export function motivoDaFalhaDaMensagem(
  mensagem: Pick<Message, "error_message" | "error_code">,
  t: (texto: string) => string,
): string {
  const codigo = mensagem.error_code ?? "";
  if (Object.hasOwn(FRASES_DA_CONVERSA, codigo)) return t(FRASES_DA_CONVERSA[codigo] as string);
  const recusa = recusaDoEnvioDeModelo(mensagem.error_message);
  const daPlataforma = codigoDaPlataforma(mensagem.error_code, mensagem.error_message) ?? recusa?.codigo ?? null;
  if (daPlataforma !== null && Object.hasOwn(FRASES_DA_PLATAFORMA, daPlataforma)) {
    return t(FRASES_DA_PLATAFORMA[daPlataforma] as string);
  }
  const gravado = mensagem.error_message?.trim() ?? "";
  // O desfecho do canal parceiro grava `<código> — <título> — <explicação>`:
  if (daPlataforma !== null && gravado.startsWith(`${daPlataforma} — `) && !SINAL_DE_TEXTO_CRU.test(gravado)) {
    return gravado.slice(0, 300);
  }
  if (recusa) {
    const { codigo: codigoDaRecusa, textoDoProvedor } = recusa;
    if (codigoDaRecusa === "erro") return t("We couldn't build the template values for this send. Nothing was sent.");
    if (!textoDoProvedor || SINAL_DE_TEXTO_CRU.test(textoDoProvedor)) return t("This message couldn't be sent.");
    // O código fica à vista: o `details` da plataforma às vezes vem sem ele.
    return (
      /^\d+$/.test(codigoDaRecusa) && !textoDoProvedor.includes(`#${codigoDaRecusa}`)
        ? `(#${codigoDaRecusa}) ${textoDoProvedor}`
        : textoDoProvedor
    ).slice(0, 300);
  }
  if (fraseDaFalhaDeCanal(codigo)) {
    // `as string`, e não `!`: é a forma que a cerca de i18n desembrulha para cobrar o espanhol de cada frase.
    return t(FRASES_DE_FALHA[codigo] as string);
  }
  if (gravado && !SINAL_DE_TEXTO_CRU.test(gravado)) return gravado.slice(0, 300);
  return t("This message couldn't be sent.");
}
