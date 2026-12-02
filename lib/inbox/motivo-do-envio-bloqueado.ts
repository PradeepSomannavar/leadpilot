
import { formatarDecorrido, type EstadoDaJanela } from "@/lib/channels/janela";
import { fonteDeTemplates } from "@/lib/channels/templates-fonte";

type Translate = (text: string) => string;


export function motivoDaJanelaFechada(
  window: EstadoDaJanela,
  provider: string | null | undefined,
  t: Translate,
): string | null {
  if (window.tipo !== "fechada") return null;


  if (fonteDeTemplates(provider) === null) {
    return t("Wait for a new message from the client to reopen support on this network.");
  }
  if (window.fechadaHaMs === null) {
    return t(
      "The client hasn't written yet — the 24-hour window never opened. Only an approved template can go out from here.",
    );
  }
  return `${t("Time since the 24-hour window closed:")} ${formatarDecorrido(window.fechadaHaMs)}. ${t("Only an approved template can go out from here — free text is rejected by the platform.")}`;
}


export function motivoDoContato(
  contact: { is_blocked?: boolean | null; is_anonymized?: boolean | null } | null | undefined,
  t: Translate,
): string | null {
  if (contact?.is_blocked) return t("Contact blocked — sending messages disabled.");
  if (contact?.is_anonymized) return t("Contact anonymized — messages can't be sent.");
  return null;
}
