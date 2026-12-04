
import { formatElapsed, type WindowState } from "@/lib/channels/janela";
import { templateSource } from "@/lib/channels/templates-fonte";

type Translate = (text: string) => string;


export function motivoDaJanelaFechada(
  window: WindowState,
  provider: string | null | undefined,
  t: Translate,
): string | null {
  if (window.tipo !== "fechada") return null;


  if (templateSource(provider) === null) {
    return t("Wait for a new message from the client to reopen support on this network.");
  }
  if (window.fechadaHaMs === null) {
    return t(
      "The client hasn't written yet — the 24-hour window never opened. Only an approved template can go out from here.",
    );
  }
  return `${t("Time since the 24-hour window closed:")} ${formatElapsed(window.fechadaHaMs)}. ${t("Only an approved template can go out from here — free text is rejected by the platform.")}`;
}


export function motivoDoContato(
  contact: { is_blocked?: boolean | null; is_anonymized?: boolean | null } | null | undefined,
  t: Translate,
): string | null {
  if (contact?.is_blocked) return t("Contact blocked — sending messages disabled.");
  if (contact?.is_anonymized) return t("Contact anonymized — messages can't be sent.");
  return null;
}
