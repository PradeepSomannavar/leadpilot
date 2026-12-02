import {
  codigoDaPlataforma,
  FRASES_DA_PLATAFORMA,
  recusaDoEnvioDeModelo,
} from "@/lib/channels/erro-da-plataforma";
import { FRASES_DE_FALHA, fraseDaFalhaDeCanal } from "@/lib/channels/frases-de-falha";
import type { Message } from "@/lib/types/messaging";


const PHRASES_OF_CONVERSATION: Record<string, string> = {
  pre_go_live: "Automatic sending blocked by the channel's test mode.",
  pre_go_live_indisponivel: "We couldn't check the AI's access. No message was sent.",
  org_suspensa: "Automatic sending blocked: the organization is suspended.",
  channel_archived: "This number was removed from the Connections Center.",
};


const SIGNAL_OF_TEXT_RAW =
  /https?:\/\/|[Ff]etch failed|\bE[A-Z_]{4,}\b|\b\d{1,3}(?:\.\d{1,3}){3}\b|\b[A-Za-z][\w.-]*:\d{2,5}\b|^[a-z0-9]+_[a-z0-9_]+|\n\s+at\s/;


export function motivoDaFalhaDaMensagem(
  message: Pick<Message, "error_message" | "error_code">,
  t: (text: string) => string,
): string {
  const code = message.error_code ?? "";
  if (Object.hasOwn(PHRASES_OF_CONVERSATION, code)) return t(PHRASES_OF_CONVERSATION[code] as string);
  const rejection = recusaDoEnvioDeModelo(message.error_message);
  const ofPlatform = codigoDaPlataforma(message.error_code, message.error_message) ?? rejection?.codigo ?? null;
  if (ofPlatform !== null && Object.hasOwn(FRASES_DA_PLATAFORMA, ofPlatform)) {
    return t(FRASES_DA_PLATAFORMA[ofPlatform] as string);
  }
  const stored = message.error_message?.trim() ?? "";

  if (ofPlatform !== null && stored.startsWith(`${ofPlatform} — `) && !SIGNAL_OF_TEXT_RAW.test(stored)) {
    return stored.slice(0, 300);
  }
  if (rejection) {
    const { codigo: codeOfRejection, textoDoProvedor: textOfProvider } = rejection;
    if (codeOfRejection === "erro") return t("We couldn't build the template values for this send. Nothing was sent.");
    if (!textOfProvider || SIGNAL_OF_TEXT_RAW.test(textOfProvider)) return t("This message couldn't be sent.");

    return (
      /^\d+$/.test(codeOfRejection) && !textOfProvider.includes(`#${codeOfRejection}`)
        ? `(#${codeOfRejection}) ${textOfProvider}`
        : textOfProvider
    ).slice(0, 300);
  }
  if (fraseDaFalhaDeCanal(code)) {

    return t(FRASES_DE_FALHA[code] as string);
  }
  if (stored && !SIGNAL_OF_TEXT_RAW.test(stored)) return stored.slice(0, 300);
  return t("This message couldn't be sent.");
}
