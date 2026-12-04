import { format, formatDistanceStrict } from "date-fns";
import type { Locale } from "date-fns";


export function horaCurta(
  iso: string | null | undefined,
  locale: Locale,
  now: Date = new Date(),
): string {
  if (!iso) return "";
  const when = new Date(iso);


  if (Number.isNaN(when.getTime())) return "";
  if (when.toDateString() === now.toDateString()) return format(when, "HH:mm");
  const days = (now.getTime() - when.getTime()) / 86_400_000;

  if (days < 7) return formatDistanceStrict(when, now, { locale });
  return format(when, "dd/MM");
}


export function dataEHoraCompletas(iso: string | null | undefined, locale: Locale): string {
  if (!iso) return "";
  const whenLocal = new Date(iso);
  if (Number.isNaN(whenLocal.getTime())) return "";
  return format(whenLocal, "dd/MM/yyyy HH:mm", { locale });
}
