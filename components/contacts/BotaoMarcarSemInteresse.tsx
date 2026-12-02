"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useMarcarSemInteresse } from "@/hooks/contacts/useSemInteresse";
import { useT } from "@/hooks/i18n/useT";
import { cn } from "@/lib/utils";

export function BotaoMarcarSemInteresse({
  contactId,
  compacto: compact = false,
  className,
  onMarcado: onMarked,
}: {
  contactId: string;
  compacto?: boolean;
  className?: string;
  onMarcado?: () => void;
}) {
  const t = useT();
  const mark = useMarcarSemInteresse(contactId);
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant="outline"
          size={compact ? "sm" : "default"}
          disabled={mark.isPending}
          className={cn("shrink-0", compact && "h-11 px-2 text-xs lg:h-7", className)}
          data-testid="marcar-sem-interesse"
        >
          <span>{t("Mark as not interested")}</span>
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Mark this contact as not interested?")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(
              "The contact leaves prospecting and campaigns. Prospecting deals that are still open move to Lost, and the prospecting follow-up is ended. The conversation is not blocked: the team keeps replying as usual. Only an administrator can undo it, in the LGPD tab.",
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={() => mark.mutate(undefined, { onSuccess: () => onMarked?.() })}>
            {t("Mark as not interested")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
