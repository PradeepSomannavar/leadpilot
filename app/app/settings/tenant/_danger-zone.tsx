"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { deleteOrganizationOperationalDataAction } from "@/app/actions/settings/apagarDadosOperacionaisDaOrganizacao";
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
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";

const ERRO_EM_PORTUGUES: Record<string, string> = {
  validation_failed: "Type the organization's name to confirm.",
  unauthenticated: "Your session expired. Sign in again to continue.",
  forbidden_tenant: "Couldn't identify your company. Reload the page.",
  forbidden_role: "Only someone who administers this company can delete the data.",
  mfa_required: "Confirm the code from your two-step verification app and try again.",
  confirmacao_nao_confere: "The name you typed doesn't match the organization's name.",
  db_error: "Couldn't delete the data right now.",
};

interface Props {
  readonly displayName: string;
}

export function OrganizationDangerZone({ displayName }: Props) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [digitado, setDigitado] = useState("");
  const [isPending, startTransition] = useTransition();

  const confere = digitado.trim() === displayName.trim();

  function handleConfirm() {
    if (!confere) return;
    startTransition(async () => {
      const resultado = await deleteOrganizationOperationalDataAction({
        confirmNome: digitado.trim(),
      });
      if (resultado.ok) {
        const c = resultado.counts;
        toast.success(
          `${t("Data deleted")}: ${c.messages} ${t("messages")}, ${c.conversations} ${t("conversations")}, ${c.crm_leads} ${t("deals")}, ${c.contacts} ${t("contacts")}.`,
        );
        setOpen(false);
        setDigitado("");
        router.refresh();
        return;
      }
      toast.error(t(ERRO_EM_PORTUGUES[resultado.error] ?? "Couldn't delete the data right now."));
    });
  }

  return (
    <Card
      data-testid="zona-de-perigo"
      className="max-w-2xl space-y-4 border-destructive/40 p-6"
    >
      <div>
        <h2 className="text-base font-semibold tracking-tight text-destructive">
          {t("Danger zone")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Permanently deletes the messages, conversations, deals, contacts, appointments, and orders in this organization. Use it to restart testing from scratch before going live with real support.",
          )}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          {t(
            "These stay in place: team members, settings, pipelines and stages, AI agents, and WhatsApp channels already connected.",
          )}
        </p>
      </div>

      <AlertDialog
        open={open}
        onOpenChange={(v) => {
          setOpen(v);
          if (!v) setDigitado("");
        }}
      >
        <AlertDialogTrigger asChild>
          <Button type="button" variant="destructive" data-testid="abrir-zona-de-perigo">
            {t("Delete all support data")}
          </Button>
        </AlertDialogTrigger>

        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Delete all support data?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                "This action is irreversible. Messages, conversations, deals, contacts, appointments, and orders from",
              )}{" "}
              <strong>{displayName}</strong> {t("will be permanently deleted.")}
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="space-y-2 py-2">
            <Label htmlFor="confirm_nome_organizacao">
              {t("Type")} <strong>{displayName}</strong> {t("to confirm")}
            </Label>
            <Input
              id="confirm_nome_organizacao"
              data-testid="confirmar-nome-da-organizacao"
              value={digitado}
              onChange={(e) => setDigitado(e.target.value)}
              autoComplete="off"
            />
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              data-testid="apagar-de-vez"
              onClick={(e) => {
                e.preventDefault();
                handleConfirm();
              }}
              disabled={!confere || isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isPending ? t("Deleting…") : t("Delete permanently")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
