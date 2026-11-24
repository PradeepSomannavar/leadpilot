"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { z } from "zod";

import { refreshCredentialsView } from "../_actions";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import {
  credentialsListQueryKey,
  type CredentialRow,
} from "@/hooks/ai/useCredentials";
import { ehProvedorDeDecisao, PROVEDORES_COM_CHAVE } from "@/lib/ai/pontos/provedores";
import { descreverErroDeValidacao } from "@/lib/ai/credenciais/erro-de-validacao";
import { useT } from "@/hooks/i18n/useT";

/**
 * The server never returns the key, only its last 4 digits. That is why
 * the new key is optional here.
 */
const formSchema = z.object({
  label: z.string().trim().min(1, "Required").max(80),
  api_key: z.string().trim().max(2048).optional(),
});

type FormValues = z.infer<typeof formSchema>;

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  credential: CredentialRow;
}

export function RotateCredentialDialog({ open, onOpenChange, credential }: Props) {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const [label, setLabel] = useState(credential.label);
  const [apiKey, setApiKey] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<keyof FormValues, string>>>({});
  const providerInfo =
    PROVEDORES_COM_CHAVE.find((p) => p.id === credential.provider) ?? PROVEDORES_COM_CHAVE[0];

  const keyChanged = apiKey.trim() !== "";
  const labelChanged = label.trim() !== credential.label;
  const changed = keyChanged || labelChanged;

  const reset = () => {
    setLabel(credential.label);
    setApiKey("");
    setErrors({});
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    const keyValue = apiKey.trim();
    // Require at least 8 characters only if a new key is supplied. A blank
    // keeps the current key, so renaming does not rotate it.
    if (keyValue !== "" && keyValue.length < 8) {
      setErrors({ api_key: t("Key too short") });
      return;
    }

    const parsed = formSchema.safeParse({ label, api_key: keyValue || undefined });
    if (!parsed.success) {
      const flat = parsed.error.flatten().fieldErrors;
      setErrors({
        label: flat.label?.[0] ? t(flat.label[0]) : undefined,
        api_key: flat.api_key?.[0] ? t(flat.api_key[0]) : undefined,
      });
      return;
    }

    if (!changed) return;

    setSubmitting(true);
    const validatingToast = keyChanged ? toast.loading(t("Key saved. Validating…")) : null;
    try {
      const body: { label?: string; api_key?: string } = {};
      if (labelChanged) body.label = label.trim();
      if (keyChanged) body.api_key = keyValue;

      await apiClient.patch(`/api/v1/ai/credentials/${credential.id}`, body);
      if (validatingToast) toast.dismiss(validatingToast);
      toast.success(
        keyChanged
          ? t("Key changed. Validation continues in the background.")
          : t("Credential updated."),
      );
      reset();
      onOpenChange(false);

      await qc.invalidateQueries({ queryKey: credentialsListQueryKey });

      if (keyChanged) {
        // The new key is tested after the response. Refetch the list only
        // while the row shows that validation is in progress.
        void (async () => {
          for (const wait of [3000, 3000, 4000]) {
            await new Promise((ready) => setTimeout(ready, wait));
            await qc.invalidateQueries({ queryKey: credentialsListQueryKey });
            const fresh = qc.getQueryData<CredentialRow[]>(credentialsListQueryKey);
            const current = fresh?.find((c) => c.id === credential.id);
            if (current?.validation_error) {
              const validationError = descreverErroDeValidacao(current.validation_error, credential.provider);
              toast.error(
                validationError.generico
                  ? `${t("Validation failed")} (${current.validation_error}).`
                  : t(validationError.frase),
              );
              return;
            }
            if (current?.validated_at) {
              if (current.models_available != null) {
                toast.success(
                  `${t("Validated")} — ${current.models_available.length} ${t("models available.")}`,
                );
              }
              return;
            }
          }
        })();
      }

      await refreshCredentialsView();
      router.refresh();
    } catch (err) {
      if (validatingToast) toast.dismiss(validatingToast);
      showApiError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const onOpenChangeWrapped = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChangeWrapped}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Edit credential")}</DialogTitle>
          <DialogDescription>
            {/* No agent is linked to Jev's key; Jev itself uses it. */}
            {ehProvedorDeDecisao(credential.provider)
              ? t(
                  "Changing the key here keeps Jev active: its next message will already use the new key. Leave the key blank to change only the name.",
                )
              : t(
                  "Changing the key here keeps the agents linked to it: their next conversation will already use the new key. Leave the key blank to change only the name.",
                )}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="cred-edit-label">{t("Name")}</Label>
            <Input
              id="cred-edit-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={t("E.g.: Production")}
              maxLength={80}
              required
            />
            {errors.label && <p className="text-xs text-destructive">{errors.label}</p>}
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between">
              <Label htmlFor="cred-edit-key">{t("New key (optional)")}</Label>
              <a
                className="text-xs underline underline-offset-4"
                href={providerInfo.ondePegarAChave}
                target="_blank"
                rel="noreferrer"
              >
                {t("Where to get the key")}
              </a>
            </div>
            <Input
              id="cred-edit-key"
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={providerInfo.prefixoDaChave}
              autoComplete="off"
            />
            <p className="text-xs text-muted-foreground">
              {t("Leave it blank to keep the current key")} (…{credential.api_key_last4 ?? "????"}).
            </p>
            {errors.api_key && <p className="text-xs text-destructive">{errors.api_key}</p>}
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChangeWrapped(false)}
              disabled={submitting}
            >
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={submitting || !changed}>
              {submitting ? t("Saving…") : t("Save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
