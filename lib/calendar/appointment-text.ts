import { tagDeIdioma } from "@/lib/i18n/dates";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

export type DeliveryReason = "primeiro_envio" | "remarcado";

export function appointmentText({
  motivo: reason = "primeiro_envio",
  startsAt,
  timeZone,
  url,
  idioma: language,
}: {
  motivo?: DeliveryReason;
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
        ? translate("Your meeting time has changed. It's now", language)
        : translate("Your appointment time has changed. It's now", language)
      : url
        ? translate("Your meeting is scheduled for", language)
        : translate("Your appointment is scheduled for", language);
  const link = url ? ` ${translate("Google Meet link:", language)} ${url}` : "";
  return `${opening} ${when} (${timeZone}).${link}`;
}
