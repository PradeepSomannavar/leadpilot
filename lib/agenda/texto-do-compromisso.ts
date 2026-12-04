import { tagDeIdioma } from "@/lib/i18n/datas";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export type MotivoDaEntrega = "primeiro_envio" | "remarcado";

export function textoDoCompromisso({
  motivo: reason = "primeiro_envio",
  startsAt,
  timeZone,
  url,
  idioma: language,
}: {
  motivo?: MotivoDaEntrega;
  startsAt: string;
  timeZone: string;
  url: string | null;
  idioma: Idioma;
}): string {
  const when = new Intl.DateTimeFormat(tagDeIdioma(language), {
    dateStyle: "short",
    timeStyle: "short",
    timeZone,
  }).format(new Date(startsAt));

  const opening =
    reason === "remarcado"
      ? url
        ? traduzir("Your meeting time has changed. It's now", language)
        : traduzir("Your appointment time has changed. It's now", language)
      : url
        ? traduzir("Your meeting is scheduled for", language)
        : traduzir("Your appointment is scheduled for", language);
  const link = url ? ` ${traduzir("Google Meet link:", language)} ${url}` : "";
  return `${opening} ${when} (${timeZone}).${link}`;
}
