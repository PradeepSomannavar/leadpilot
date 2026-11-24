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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { credentialsListQueryKey, type CredentialRow, type ServiceProvider } from "@/hooks/ai/useCredentials";
import {
  IDS_COM_CHAVE,
  PROVEDORES_COM_CHAVE,
  PROVEDOR_POR_ASSINATURA,
  type ProvedorComChave,
} from "@/lib/ai/pontos/provedores";
import { IDS_DE_SERVICO, PROVEDORES_DE_SERVICO } from "@/lib/ai/pontos/provedores-de-servico";
import { descreverErroDeValidacao } from "@/lib/ai/credenciais/erro-de-validacao";
import { useT } from "@/hooks/i18n/useT";

/**
 * The subscription provider message also returned by the route when someone
 * tries to register the account by pasting an API key.
 */
const SUBSCRIPTION_MESSAGE =
  "The ChatGPT account isn't registered by pasting a key: it connects through the login button in AI › Credentials.";

const formSchema = z.object({
  // Derive from the same lists as the route (`lib/ai/pontos/provedores.ts` and `provedores-de-servico.ts`).
  provider: z.enum([...IDS_COM_CHAVE, ...IDS_DE_SERVICO]),
  // Let people paste only the key. If the name is blank, use the provider name
  // (see `onSubmit`): the database requires one, but users need not invent one.
  label: z.string().trim().max(80),
  // Enforce the 8-character minimum in `onSubmit`: a ChatGPT subscription is
  // the only provider with no key to paste (#2952), so the schema cannot require it.
  api_key: z.string().trim().max(2048),
  /** Only the custom provider has this setting (#1642); show the field when selected. */
  base_url: z.string().trim().max(500),
});

type FormValues = z.infer<typeof formSchema>;

interface CreateResponse {
  data: CredentialRow;
}

interface TestResponse {
  ok: boolean;
  models: string[];
  error: string | null;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The Jev card opens the dialog with Jev selected; Credentials defaults to Anthropic. */
  providerInicial?: ProvedorComChave;
  /** Runs after saving so callers outside Credentials can refresh their data. */
  aoSalvar?: () => void;
}

export function AddCredentialDialog({ open, onOpenChange, providerInicial: initialProvider = "anthropic", aoSalvar: onSaved }: Props) {
  const t = useT();
  const router = useRouter();
  const qc = useQueryClient();
  const [provider, setProvider] = useState<ProvedorComChave | ServiceProvider>(initialProvider);
  const [label, setLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  /** OpenAI-compatible API address, used only by the custom provider. */
  const [baseUrl, setBaseUrl] = useState("");
  /** Result of the connectivity check that runs before saving. */
  const [connection, setConnection] = useState<{ ok: boolean; modelos: number; erro: string | null } | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<keyof FormValues, string>>>({});
  const providerInfo =
    PROVEDORES_COM_CHAVE.find((p) => p.id === provider) ??
    PROVEDORES_DE_SERVICO.find((p) => p.id === provider) ??
    PROVEDORES_COM_CHAVE[0];
  /** Connect the ChatGPT account by signing in, not by pasting a key (#2952). */
  const isSubscription = provider === PROVEDOR_POR_ASSINATURA;

  const reset = () => {
    setProvider(initialProvider);
    setLabel("");
    setApiKey("");
    setBaseUrl("");
    setConnection(null);
    setErrors({});
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    // Check key length here, not in the schema: only this step knows whether
    // the selected provider is the subscription, which has no key to paste (#2952).
    if (!isSubscription && apiKey.trim().length < 8) {
      setErrors({ api_key: t("Key too short") });
      return;
    }

    if (provider === "custom" && !/^https?:\/\/\S+$/.test(baseUrl.trim())) {
      setErrors({
        base_url: t("Enter the address (base URL) starting with http:// or https://."),
      });
      return;
    }

    const parsed = formSchema.safeParse({ provider, label, api_key: apiKey, base_url: baseUrl });
    if (!parsed.success) {
      const flat = parsed.error.flatten().fieldErrors;
      setErrors({
        provider: flat.provider?.[0] ? t(flat.provider[0]) : undefined,
        label: flat.label?.[0] ? t(flat.label[0]) : undefined,
        api_key: flat.api_key?.[0] ? t(flat.api_key[0]) : undefined,
      });
      return;
    }

    // A ChatGPT subscription has no API key. The credential comes from login
    // (PKCE), and the route rejects pasted keys by design.
    if (isSubscription) {
      toast.error(t(SUBSCRIPTION_MESSAGE));
      return;
    }

    // Only for a custom provider does the operator supply the address,
    // so verify it before saving.
    if (provider === "custom") {
      setConnection(null);
      const testingToast = toast.loading(t("Testing the connection with the provider…"));
      try {
        const teste = await apiClient.post<{ data: TestResponse }>("/api/v1/ai/credentials/test", {
          base_url: baseUrl.trim(),
          api_key: apiKey,
        });
        toast.dismiss(testingToast);
        if (!teste.data.ok) {
          // Keep the dialog open, show the message for the error code, and
          // save nothing. The field to correct is right above the error.
          setConnection({ ok: false, modelos: 0, erro: teste.data.error });
          toast.error(t("Couldn't reach this address. Check the base URL and the key."));
          return;
        }
        setConnection({ ok: true, modelos: teste.data.models.length, erro: null });
        toast.success(t("Connection confirmed with the provider."));
      } catch (err) {
        toast.dismiss(testingToast);
        showApiError(err);
        return;
      }
    }

    setSubmitting(true);
    const validatingToast = toast.loading(t("Credential saved. Validating…"));
    try {
      const { base_url, ...withoutAddress } = parsed.data;
      const res = await apiClient.post<CreateResponse>("/api/v1/ai/credentials", {
        ...withoutAddress,
        label: parsed.data.label || providerInfo.rotulo,
        // Include this only for the custom provider. Built-in providers
        // continue to send exactly the same body as before.
        ...(base_url.trim() !== "" ? { base_url: base_url.trim() } : {}),
      });
      toast.dismiss(validatingToast);
      toast.success(t("Credential saved. Validating in the background."));
      reset();
      onOpenChange(false);
      onSaved?.();

      // Refetch once after ~3s so the card reflects `validated_at`.
      setTimeout(async () => {
        await qc.invalidateQueries({ queryKey: credentialsListQueryKey });
        const fresh = qc.getQueryData<CredentialRow[]>(credentialsListQueryKey);
        const justCreated = fresh?.find((c) => c.id === res.data.id);
        if (justCreated?.models_available != null) {
          // "Models" does not describe a voice provider's catalog. The key
          // returns the account's voices, not chat models.
          const substantivo = PROVEDORES_DE_SERVICO.some((p) => p.id === justCreated.provider)
            ? t("voices available.")
            : t("models available.");
          toast.success(
            `${t("Validated")} — ${justCreated.models_available.length} ${substantivo}`,
          );
        } else if (justCreated?.validation_error) {
          const validationError = descreverErroDeValidacao(justCreated.validation_error, justCreated.provider);
          toast.error(
            validationError.generico
              ? `${t("Validation failed")} (${justCreated.validation_error}).`
              : t(validationError.frase),
          );
        }
      }, 3000);

      await qc.invalidateQueries({ queryKey: credentialsListQueryKey });
      await refreshCredentialsView();
      router.refresh();
    } catch (err) {
      toast.dismiss(validatingToast);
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
          <DialogTitle>{t("Add credential")}</DialogTitle>
          <DialogDescription>
            {t("The key is stored encrypted. Once saved, only the last four characters appear on screen.")}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="cred-provider">{t("Provider")}</Label>
            <Select value={provider} onValueChange={(v) => setProvider(v as ProvedorComChave | ServiceProvider)}>
              <SelectTrigger id="cred-provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {PROVEDORES_COM_CHAVE.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.rotulo}
                    </SelectItem>
                  ))}
                </SelectGroup>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>{t("Voice services")}</SelectLabel>
                  {PROVEDORES_DE_SERVICO.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.rotulo}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{t(providerInfo.quandoUsar)}</p>
            {errors.provider && (
              <p className="text-xs text-destructive">{errors.provider}</p>
            )}
          </div>

          {provider === "custom" && (
            <div className="space-y-2">
              <Label htmlFor="cred-base-url">{t("Address (base URL)")}</Label>
              <Input
                id="cred-base-url"
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(e.target.value);
                  setConnection(null);
                }}
                placeholder={t("Required — e.g., https://your-gateway.example/v1")}
                autoComplete="off"
                required
              />
              {errors.base_url && <p className="text-xs text-destructive">{errors.base_url}</p>}
              {connection && !connection.ok && (
                <p className="text-xs text-destructive">
                  {connection.erro === null
                    ? ""
                    : (() => {
                        const described = descreverErroDeValidacao(connection.erro, provider);
                        return described.generico
                          ? `${t("Validation failed")} (${connection.erro}).`
                          : t(described.frase);
                      })()}
                </p>
              )}
              {connection?.ok && (
                <p className="text-xs text-muted-foreground">
                  {`${t("Connection OK")} — ${connection.modelos} ${t("models available.")}`}
                </p>
              )}
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="cred-label">{t("Name")}</Label>
            <Input
              id="cred-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={t("Optional — e.g., Clinic key")}
              maxLength={80}
            />
            {errors.label && <p className="text-xs text-destructive">{errors.label}</p>}
          </div>

          <div className="space-y-2">
            <div className="flex items-baseline justify-between">
              <Label htmlFor="cred-key">{t("Key")}</Label>
              {/* The custom provider has no key portal: the operator's gateway
                  issues the key. Do not render a link to an address that
                  goes nowhere. */}
              {provider !== "custom" && (
                <a
                  className="text-xs underline underline-offset-4"
                  href={providerInfo.ondePegarAChave}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("Where to get the key")}
                </a>
              )}
            </div>
            <Input
              id="cred-key"
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={providerInfo.prefixoDaChave}
              autoComplete="off"
              required={!isSubscription}
            />
            {isSubscription && (
              <p className="text-xs text-muted-foreground">{t(SUBSCRIPTION_MESSAGE)}</p>
            )}
            {errors.api_key && (
              <p className="text-xs text-destructive">{errors.api_key}</p>
            )}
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
            <Button type="submit" disabled={submitting}>
              {submitting ? t("Saving…") : t("Save and validate")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
