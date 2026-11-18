"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useDeleteTenant } from "@/hooks/useDeleteTenant";
import type { TenantCounts } from "@/hooks/useTenantDetail";
import { useT } from "@/hooks/i18n/useT";

interface DeleteTenantDialogProps {
  open: boolean;
  onClose: () => void;
  organizationId: string;
  slug: string;
  displayName: string;
  counts: TenantCounts;
}

/**
 * A exclusão DEFINITIVA de um tenant. Três travas na tela, espelhando as do
 * servidor: o tenant já está suspenso (o botão só existe nesse estado), o admin
 * digita o identificador exato e escreve o motivo. A tela diz o que some, o que
 * fica e que não há volta — não "tem certeza?".
 */
export function DeleteTenantDialog({
  open,
  onClose,
  organizationId,
  slug,
  displayName,
  counts,
}: DeleteTenantDialogProps) {
  const t = useT();
  const router = useRouter();
  const [confirmacao, setConfirmacao] = useState("");
  const [motivo, setMotivo] = useState("");
  const excluir = useDeleteTenant();

  const confere = confirmacao.trim() === slug;
  const motivoOk = motivo.trim().length >= 10;

  function fechar() {
    if (excluir.isPending) return;
    setConfirmacao("");
    setMotivo("");
    onClose();
  }

  function confirmar() {
    excluir.mutate(
      { id: organizationId, confirmacao: confirmacao.trim(), motivo: motivo.trim() },
      {
        onSuccess: (res) => {
          const r = res.data;
          const falhasExternas =
            r.canais.filter((c) => c.desfecho === "falhou").length +
            (r.voz === "falhou" ? 1 : 0) +
            (r.nuvemshop === "falhou" ? 1 : 0);
          toast.success(t("Tenant deleted."), {
            description: [
              `${t("Logins removed")}: ${r.usuarios.removidos.length}`,
              `${t("Logins kept (they belong to another company or are referenced)")}: ${r.usuarios.mantidos.length}`,
              `${t("Files removed")}: ${r.arquivos.removidos}/${r.arquivos.encontrados}`,
              falhasExternas > 0
                ? `${t("External integrations that didn't respond")}: ${falhasExternas}`
                : null,
            ]
              .filter(Boolean)
              .join(" · "),
            duration: 15_000,
          });
          router.push("/admin/tenants");
        },
        onError: (err: Error) => {
          toast.error(t("The deletion wasn't completed"), { description: err.message });
        },
      },
    );
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(aberto) => {
        if (!aberto) fechar();
      }}
    >
      <AlertDialogContent className="max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Permanently delete tenant")}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3 text-sm">
              <p className="font-medium text-destructive">
                {t("This action is irreversible. There's no way to recover the tenant afterwards.")}
              </p>
              <p>
                {t("Will be deleted")}: {counts.user_count} {t("user links")},{" "}
                {counts.conversations_count} {t("conversations")}, {counts.messages_count}{" "}
                {t("messages")}, {counts.leads_count} {t("leads")}{" "}
                {t("and all other data of")} <strong>{displayName}</strong>{" "}
                {t(
                  "— files, agents, integrations and settings. WhatsApp sessions are disconnected.",
                )}
              </p>
              <p>
                {t(
                  "Kept: the audit record of the deletion and the summary of LGPD requests handled. Logins that belonged only to this tenant are removed; anyone who is part of another company stays.",
                )}
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="space-y-4 py-1">
          <div className="space-y-2">
            <Label htmlFor="delete-reason">
              {t("Reason for deletion")}{" "}
              <span className="text-xs font-normal text-muted-foreground">
                ({motivo.length}/500)
              </span>
            </Label>
            <Textarea
              id="delete-reason"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder={t("E.g.: contract ended at the customer's request (minimum 10 characters)")}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="delete-confirm">
              {t("To confirm, type the tenant identifier")}:{" "}
              <code className="rounded-md bg-muted px-1 py-0.5 text-xs">{slug}</code>
            </Label>
            <Input
              id="delete-confirm"
              value={confirmacao}
              onChange={(e) => setConfirmacao(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={confirmacao.length > 0 && !confere}
            />
          </div>
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel onClick={fechar} disabled={excluir.isPending}>
            {t("Cancel")}
          </AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={confirmar}
            disabled={!confere || !motivoOk || excluir.isPending}
          >
            {excluir.isPending ? t("Deleting…") : t("Delete permanently")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
