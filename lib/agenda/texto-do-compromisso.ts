import { tagDeIdioma } from "@/lib/i18n/datas";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

/** Por que esta entrega está saindo. Viaja no `payload` do job. */
export type MotivoDaEntrega = "primeiro_envio" | "remarcado";

/** O texto do compromisso que chega ao cliente. */
export function textoDoCompromisso({
  motivo = "primeiro_envio",
  startsAt,
  timeZone,
  url,
  idioma,
}: {
  /** Ausente = primeiro envio, que é o comportamento de quem não declara nada. */
  motivo?: MotivoDaEntrega;
  startsAt: string;
  timeZone: string;
  /** `null` = compromisso sem reunião online (presencial, telefone). */
  url: string | null;
  idioma: Idioma;
}): string {
  const quando = new Intl.DateTimeFormat(tagDeIdioma(idioma), {
    dateStyle: "short",
    timeStyle: "short",
    timeZone,
  }).format(new Date(startsAt));

  const abertura =
    motivo === "remarcado"
      ? url
        ? traduzir("Your meeting time has changed. It's now", idioma)
        : traduzir("Your appointment time has changed. It's now", idioma)
      : url
        ? traduzir("Your meeting is scheduled for", idioma)
        : traduzir("Your appointment is scheduled for", idioma);
  const link = url ? ` ${traduzir("Google Meet link:", idioma)} ${url}` : "";
  return `${abertura} ${quando} (${timeZone}).${link}`;
}
