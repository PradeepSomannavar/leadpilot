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

/**
 * "MARCAR SEM INTERESSE" (decisão D3) — o mesmo gesto na ficha do contato e no painel
 * da conversa, num componente só, para o texto da confirmação nunca divergir entre os
 * dois lugares.
 *
 * Quem chama decide SE o botão aparece (papel, suporte somente leitura, contato
 * anonimizado, recusa já registrada): este componente só desenha e confirma. A
 * confirmação existe porque só um administrador desfaz (aba LGPD).
 */
export function BotaoMarcarSemInteresse({
  contactId,
  compacto = false,
  className,
  onMarcado,
}: {
  contactId: string;
  /** O tamanho dos botões do painel da conversa. */
  compacto?: boolean;
  className?: string;
  /** Chamado depois de gravar: o painel da conversa relê os negócios. */
  onMarcado?: () => void;
}) {
  const t = useT();
  const marcar = useMarcarSemInteresse(contactId);
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant="outline"
          size={compacto ? "sm" : "default"}
          disabled={marcar.isPending}
          className={cn("shrink-0", compacto && "h-11 px-2 text-xs lg:h-7", className)}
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
          <AlertDialogAction onClick={() => marcar.mutate(undefined, { onSuccess: () => onMarcado?.() })}>
            {t("Mark as not interested")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
