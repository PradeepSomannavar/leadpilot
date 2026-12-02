"use client";
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";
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
import { Button } from "@/components/ui/button";
import type { ResultadoDaFusao } from "@/hooks/contacts/useMergeContacts";

interface Props {
  aberto: boolean;
  onAbertoChange: (openLocal: boolean) => void;
  nomeDeQuemFica: string;
  nomesAbsorvidos: string;
  pendente: boolean;
  onConfirmar: () => void;
}

export function ConfirmarJuncao({
  aberto: openLocal2,
  onAbertoChange: onOpenChangeLocal,
  nomeDeQuemFica: nameOfWhoStays,
  nomesAbsorvidos: namesAbsorbedItems,
  pendente: pending,
  onConfirmar: onConfirm,
}: Props) {
  const t = useT();
  return (
    <AlertDialog open={openLocal2} onOpenChange={onOpenChangeLocal}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Merge these records?")}</AlertDialogTitle>
          <AlertDialogDescription>
            {`${nameOfWhoStays} ${t("stays.")} ${namesAbsorbedItems} ${t(
              "will be merged in and removed from the contact list. Messages, deals, and history move to the one that stays. This can't be undone.",
            )}`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{t("Cancel")}</AlertDialogCancel>
          <Button variant="destructive" onClick={onConfirm} disabled={pending}>
            {pending ? t("Merging…") : t("Merge contacts")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function avisarResultadoDaJuncao(
  res: ResultadoDaFusao,
  t: (text: string) => string,
): void {
  const pendingItems = Object.values(res.nao_repontado).reduce((a, b) => a + b, 0);
  if (pendingItems > 0) {
    toast.warning(
      t("Contacts merged. {n} record(s) remained on the old record — check the audit log.").replace(
        "{n}",
        String(pendingItems),
      ),
    );
  } else {
    toast.success(t("Contacts merged."));
  }
}
