"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { refreshCredentialsView } from "../_actions";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ArrowsClockwise, PencilSimple, Trash } from "@/lib/ui/icons";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import {
  credentialStatus,
  credentialsListQueryKey,
  type CredentialRow,
  type CredentialStatus,
} from "@/hooks/ai/useCredentials";
import { useT } from "@/hooks/i18n/useT";
import { ehProvedorDeDecisao, PROVEDORES_COM_CHAVE } from "@/lib/ai/pontos/provedores";
import { PROVEDORES_DE_SERVICO } from "@/lib/ai/pontos/provedores-de-servico";
import { descreverErroDeValidacao } from "@/lib/ai/credenciais/erro-de-validacao";
import { OndeOTextoEProcessado } from "../../_components/OndeOTextoEProcessado";
import { RotateCredentialDialog } from "./RotateCredentialDialog";

interface Props {
  credential: CredentialRow;
  canWrite: boolean;
  usageCount: number;
  /**
   * Tasks using this key outside agents (currently Jev's). Unlike `usageCount`,
   * this does not block deletion: deleting the key disables Jev, as the dialog warns.
   */
  usadaEm?: readonly string[];
  /** Deletion dialog copy for Jev's active key (`avisoAoExcluirAChaveDoJev`). */
  avisoAoExcluir?: readonly string[];
}

const STATUS_LABEL: Record<CredentialStatus, string> = {
  validated: "Validated",
  validating: "Validating…",
  unvalidated: "Not validated",
  invalid: "Invalid",
  inactive: "Inactive",
};

const STATUS_VARIANT: Record<CredentialStatus, "default" | "secondary" | "destructive" | "outline"> = {
  validated: "default",
  validating: "secondary",
  unvalidated: "outline",
  invalid: "destructive",
  inactive: "outline",
};

export function CredentialCard({ credential, canWrite, usageCount, usadaEm: usedIn = [], avisoAoExcluir: deleteWarning }: Props) {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  const status = credentialStatus(credential);
  const last4 = credential.api_key_last4 ?? "????";
  const inUse = usageCount > 0;
  const validationError = descreverErroDeValidacao(credential.validation_error, credential.provider);
  const providerInfo =
    PROVEDORES_COM_CHAVE.find((p) => p.id === credential.provider) ??
    PROVEDORES_DE_SERVICO.find((p) => p.id === credential.provider);
  const isVoiceService = PROVEDORES_DE_SERVICO.some((p) => p.id === credential.provider);

  const onRevalidate = () => {
    startTransition(async () => {
      try {
        await apiClient.post(`/api/v1/ai/credentials/${credential.id}/revalidate`, {});
        toast.success(t("Revalidating…"));
        await qc.invalidateQueries({ queryKey: credentialsListQueryKey });
      } catch (err) {
        showApiError(err);
      }
    });
  };

  const onDelete = () => {
    startTransition(async () => {
      try {
        const res = await apiClient.delete<{ data?: { jev_desligado?: boolean } }>(
          `/api/v1/ai/credentials/${credential.id}`,
        );
        toast.success(
          res?.data?.jev_desligado
            ? t("Credential removed. Jev was turned off.")
            : t("Credential removed."),
        );
        setDeleteOpen(false);
        await qc.invalidateQueries({ queryKey: credentialsListQueryKey });
        await refreshCredentialsView();
        router.refresh();
      } catch (err) {
        showApiError(err);
      }
    });
  };

  const deleteButton = (
    <Button
      variant="ghost"
      size="icon"
      aria-label={t("Delete credential")}
      disabled={!canWrite || inUse || isPending}
      onClick={() => setDeleteOpen(true)}
    >
      <Trash size={14} aria-hidden />
    </Button>
  );

  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-medium" title={credential.label}>
            {credential.label}
          </h3>
          <p className="font-mono text-xs text-muted-foreground">
            …{last4}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Badge variant={STATUS_VARIANT[status]} className="text-xs">
            {t(STATUS_LABEL[status])}
          </Badge>
        </div>
      </div>

      {/*
        Show this row for every saved key, including those with no declared
        country. Operators need to know where text goes after registering a
        key. Providers missing from the catalog fall back to `desconhecido`,
        so say the country is undeclared instead of hiding the row.
      */}
      <OndeOTextoEProcessado
        provedor={{ pais: providerInfo?.pais ?? "desconhecido", fonteDoPais: providerInfo?.fonteDoPais ?? null }}
      />

      {credential.validation_error && (
        <p className="text-xs text-destructive" title={credential.validation_error}>
          {validationError.generico
            ? `${t("Validation failed")} (${credential.validation_error}).`
            : t(validationError.frase)}
          {validationError.chaveErrada && providerInfo && (
            <>
              {" "}
              <a
                className="underline underline-offset-4"
                href={providerInfo.ondePegarAChave}
                target="_blank"
                rel="noreferrer"
              >
                {t("Where to get the key")}
              </a>
            </>
          )}
        </p>
      )}

      {status === "unvalidated" && (
        <p className="text-xs text-muted-foreground">
          {t("Validation didn't finish. Click revalidate to test the key now.")}
        </p>
      )}

      {/* "In use by" counts agent versions, none of which reference Jev's key.
          Showing 0 directly above "Used in" made it look as though deleting
          that key would have no effect. */}
      {!ehProvedorDeDecisao(credential.provider) && (
        <dl className="grid grid-cols-2 gap-2 text-xs">
          <div>
            <dt className="text-muted-foreground">{t(isVoiceService ? "Voices" : "Models")}</dt>
            <dd className="font-mono">{credential.models_available?.length ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t("In use by")}</dt>
            <dd className="font-mono">{usageCount}</dd>
          </div>
        </dl>
      )}

      {usedIn.length > 0 && (
        <p className="text-xs" data-testid="credencial-usada-em">
          <span className="text-muted-foreground">{t("Used in")}:</span>{" "}
          {usedIn.map((task) => t(task)).join(", ")}
        </p>
      )}

      {canWrite && (
        <div className="flex items-center justify-end gap-1 pt-1">
          {/* Rotation avoids deletion, so it is available even when the key
              is in use. This is how an operator changes a published agent's
              key. */}
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Edit credential")}
            disabled={isPending}
            onClick={() => setEditOpen(true)}
          >
            <PencilSimple size={14} aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("Revalidate credential")}
            disabled={isPending}
            onClick={onRevalidate}
          >
            <ArrowsClockwise size={14} aria-hidden />
          </Button>
          {inUse ? (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span tabIndex={0}>{deleteButton}</span>
                </TooltipTrigger>
                {/* Without a max width, Radix uses `minWidth: max-content`. This
                    267-character message becomes one ~1467px line and clips at
                    1280, 1366, and 1440. Follow the PlatformAdminsTable pattern. */}
                <TooltipContent className="max-w-xs break-words">
                  {t("In use by")} {usageCount} {t("agent version(s)")}. {t("To change the key, use edit. To delete it, no version can be using the key — and a version that's already published or replaced can no longer be pointed to another key, so deletion stays locked while that history exists.")}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          ) : (
            deleteButton
          )}
        </div>
      )}

      <RotateCredentialDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        credential={credential}
      />

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("Remove credential")} &ldquo;{credential.label}&rdquo;?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {/* The dialog only opens with `usageCount === 0` because the
                  button is disabled for keys in use. The old warning about
                  agents failing described an impossible case here. Explain
                  that deletion is permanent and, for Jev's nonblocking key,
                  that the route will disable Jev. */}
              {deleteWarning && <>{deleteWarning.map((frase) => t(frase)).join(" ")} </>}
              {t("This action can't be undone.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={onDelete} disabled={isPending}>
              {t("Remove")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
