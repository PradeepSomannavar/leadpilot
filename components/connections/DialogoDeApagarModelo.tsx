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
} from "@/components/ui/alert-dialog";
import { useT } from "@/hooks/i18n/useT";

export interface AlvoDoApagamento {
  name: string;
  language: string;
  usos: string[] | null;
}

export function DialogoDeApagarModelo({
  alvo: target,
  apagando: deleting = false,
  onCancelar: onCancel,
  onConfirmar: onConfirm,
}: {
  alvo: AlvoDoApagamento | null;
  apagando?: boolean;
  onCancelar: () => void;
  onConfirmar: (confirmed: boolean) => void;
}) {
  const t = useT();
  const inUsage = (target?.usos?.length ?? 0) > 0;

  return (
    <AlertDialog open={target !== null} onOpenChange={(v) => !v && !deleting && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("Delete template")} <span className="font-mono">{target?.name}</span>?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t(
              "It's also deleted on the WhatsApp platform, and this can't be undone. Meta won't let you use the same name again for 30 days.",
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {inUsage && (
          <div className="rounded-md border border-amber-300 bg-amber-50/50 p-2 text-sm dark:border-amber-800/60 dark:bg-amber-950/20">
            <p className="font-medium">{t("This template is in use:")}</p>
            <ul className="mt-1 list-disc pl-5">
              {(target?.usos ?? []).map((u) => (
                <li key={u}>{u}</li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-muted-foreground">
              {t(
                "Without it, this follow-up step is skipped and the agent can't send it. Change it first, or delete it anyway.",
              )}
            </p>
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>{t("Cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={deleting}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            onClick={(e) => {
              e.preventDefault();
              onConfirm(target?.usos !== null && target?.usos !== undefined);
            }}
          >
            {deleting
              ? t("Deleting…")
              : inUsage
                ? t("Delete anyway")
                : t("Delete")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
