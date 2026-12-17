"use client";

import { useDateLocale } from "@/hooks/i18n/useLocaleDeData";
import Link from "next/link";
import { formatDistanceToNowStrict } from "date-fns";

import { Robot, Gear } from "@/lib/ui/icons";
import { displayedAuthor, changedByAgent } from "@/lib/operations/authorship";
import { cn } from "@/lib/utils";
import { useT } from "@/hooks/i18n/useT";

export function AuthorshipBadge({
  kind,
  em: inLocal,
  className,
}: {
  kind: string | null;
  em: string | null;
  className?: string;
}) {
  const localeOfData = useDateLocale();
  const t = useT();
  const text = displayedAuthor(kind);
  if (!text) return null;

  const ofAgent = changedByAgent(kind);
  const Icon = ofAgent ? Robot : Gear;
  const when = inLocal
    ? ` ${formatDistanceToNowStrict(new Date(inLocal), { addSuffix: true, locale: localeOfData })}`
    : "";

  return (
    <Link
      href="/app/audit"
      className={cn(
        "inline-flex w-fit items-center gap-1 rounded-sm text-xs underline-offset-2 hover:underline",
        ofAgent ? "font-medium text-accent" : "text-muted-foreground",
        className,
      )}
      data-autoria={kind ?? "desconhecida"}
      title={t("View what changed in the history")}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>
        {t(text)}
        {when} {t("— view what changed")}
      </span>
    </Link>
  );
}
