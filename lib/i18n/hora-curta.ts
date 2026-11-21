import { format, formatDistanceStrict } from "date-fns";
import type { Locale } from "date-fns";

/** O "quando" curto de uma linha de conversa: `14:32`, `há 3 dias`, `28/10`. */
export function horaCurta(
  iso: string | null | undefined,
  locale: Locale,
  agora: Date = new Date(),
): string {
  if (!iso) return "";
  const quando = new Date(iso);
  // Data inválida (dado legado, string vazia com espaço) não vira "Invalid Date"
  // na tela: a linha fica sem a hora, como se ela não existisse.
  if (Number.isNaN(quando.getTime())) return "";
  if (quando.toDateString() === agora.toDateString()) return format(quando, "HH:mm");
  const dias = (agora.getTime() - quando.getTime()) / 86_400_000;
  // A distância é medida contra o `agora` recebido, e não contra `Date.now()`:
  if (dias < 7) return formatDistanceStrict(quando, agora, { locale });
  return format(quando, "dd/MM");
}

/** A data e a hora completas — para o `title` do trecho curto. */
export function dataEHoraCompletas(iso: string | null | undefined, locale: Locale): string {
  if (!iso) return "";
  const quando = new Date(iso);
  if (Number.isNaN(quando.getTime())) return "";
  return format(quando, "dd/MM/yyyy HH:mm", { locale });
}
