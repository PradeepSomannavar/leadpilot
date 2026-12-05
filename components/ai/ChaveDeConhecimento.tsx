"use client";

import { useT } from "@/hooks/i18n/useT";
import { useState } from "react";
import Link from "next/link";
import { KeyRound, CheckCircle2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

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
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { KnowledgeBaseProvider } from "@/lib/ai/embeddings/chave";
import type { KeyState } from "@/lib/ai/embeddings/estado";

export type { KeyState };

type ProviderOfKey = "openai" | "openrouter" | "google";

const NAME_OF_PROVIDER: Record<KnowledgeBaseProvider, string> = { openai: "OpenAI", google: "Google" };

const WHERE_GET: Record<ProviderOfKey, { url: string; texto: string; placeholder: string }> = {
  openai: {
    url: "https://platform.openai.com/api-keys",
    texto: "platform.openai.com/api-keys",
    placeholder: "sk-…",
  },
  openrouter: { url: "https://openrouter.ai/keys", texto: "openrouter.ai/keys", placeholder: "sk-or-…" },
  google: {
    url: "https://aistudio.google.com/apikey",
    texto: "aistudio.google.com/apikey",
    placeholder: "AIza…",
  },
};

interface Props {
  estado: KeyState;
  onChaveCadastrada: () => void;
}

export function ChaveDeConhecimento({ estado: state, onChaveCadastrada: onKeyRegistered }: Props) {
  const t = useT();
  const [opening, setOpening] = useState(false);
  const withoutKey = state.familia_sem_chave;
  const [providerLocal, setProvider] = useState<ProviderOfKey>(withoutKey ?? "openai");
  const [labelLocal, setLabel] = useState("");
  const [keyLocal, setKey] = useState("");
  const [sending, setSending] = useState(false);
  const nameOfKey =
    providerLocal === "openrouter"
      ? t("OpenRouter key")
      : providerLocal === "google"
        ? t("Google key")
        : t("OpenAI key");

  async function register() {
    if (keyLocal.trim().length < 8) {
      toast.error(t("Paste the whole key before saving."));
      return;
    }
    setSending(true);
    try {
      await apiClient.post("/api/v1/ai/credentials", {
        provider: providerLocal,
        label: labelLocal.trim() || nameOfKey,
        api_key: keyLocal.trim(),
      });
      toast.success(t("Key saved. We're checking it with the provider — this takes a few seconds."));
      setKey("");
      setOpening(false);
      onKeyRegistered();
    } catch (err) {
      showApiError(err);
    } finally {
      setSending(false);
    }
  }

  const checking =
    !state.pode_indexar &&
    state.credenciais_embedding.some((c) => c.is_active && !c.validated_at && !c.validation_error);

  if (checking) {
    return (
      <div
        data-testid="conhecimento-chave-conferindo"
        className="flex items-center gap-2 text-xs text-text-muted"
      >
        <KeyRound className="h-3.5 w-3.5 animate-pulse" aria-hidden />
        <span>{t("Checking the embedding key — this takes a few seconds.")}</span>
      </div>
    );
  }

  if (state.pode_indexar) {
    return (
      <div
        data-testid="conhecimento-chave-ok"
        className="flex flex-wrap items-center gap-2 text-xs text-text-muted"
      >
        <CheckCircle2 className="h-3.5 w-3.5 text-success-fg" aria-hidden />
        <span>
          {t("Ready to prepare material.")}{" "}
          {state.chave_em_uso ? (
            <>
              {t("Using the key")}{" "}
              <span className="font-medium text-foreground">{state.chave_em_uso}</span>.
            </>
          ) : (
            state.explicacao ? t(state.explicacao) : null
          )}
        </span>
        {state.avisos.map((a) => (
          <span key={a} className="w-full text-warning-fg">
            {t(a)}
          </span>
        ))}
        {state.provedor ? (
          <ChangeOfProvider
            atual={state.provedor}
            destino={state.pode_trocar_para}
            onTrocado={onKeyRegistered}
          />
        ) : null}
      </div>
    );
  }

  return (
    <Card
      data-testid="conhecimento-sem-chave"
      className="space-y-3 border-warning-bg bg-warning-bg/20 p-4"
    >
      <div className="flex items-start gap-2">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning-fg" aria-hidden />
        <div className="space-y-1">
          <h3 className="text-sm font-medium">
            {withoutKey === "google"
              ? t("The knowledge base is prepared by Google, and the Google key is no longer usable")
              : withoutKey === "openai"
                ? t("The knowledge base is prepared by OpenAI, and there's no usable OpenAI key left")
                : t("An embedding key is missing for the agent to learn your material")}
          </h3>
          <p className="text-xs text-text-muted">
            {withoutKey
              ?
                t(
                  "The agent can't query the material until this is resolved. Keys from another provider aren't used on their own: material that's already prepared can only be found with the same provider. Register the key again or switch providers, which rebuilds the knowledge base.",
                )
              : t(
                  "The material is prepared by OpenAI (text-embedding-3-small, also via OpenRouter) or by Google (gemini-embedding-001). Without one of these keys, you can register the document, but it stays waiting to be prepared.",
                )}
          </p>
        </div>
      </div>
      {withoutKey ? (
        <ChangeOfProvider
          atual={withoutKey}
          destino={state.pode_trocar_para}
          onTrocado={onKeyRegistered}
        />
      ) : null}

      {opening ? (
        <div className="space-y-3">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("Embedding key provider")}</legend>
            <div className="flex gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="embedding-provider"
                  value="openai"
                  checked={providerLocal === "openai"}
                  onChange={() => setProvider("openai")}
                  disabled={sending}
                />
                OpenAI
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="embedding-provider"
                  value="openrouter"
                  data-testid="conhecimento-provedor-openrouter"
                  checked={providerLocal === "openrouter"}
                  onChange={() => setProvider("openrouter")}
                  disabled={sending}
                />
                OpenRouter
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="embedding-provider"
                  value="google"
                  data-testid="conhecimento-provedor-google"
                  checked={providerLocal === "google"}
                  onChange={() => setProvider("google")}
                  disabled={sending}
                />
                Google
              </label>
            </div>
            <p className="text-xs text-text-muted">
              {t("The materials' text is sent to the chosen provider to prepare the search.")}
            </p>
          </fieldset>
          <div className="space-y-1">
            <Label htmlFor="chave-rotulo">{t("What you want to call this key")}</Label>
            <Input
              id="chave-rotulo"
              value={labelLocal}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={nameOfKey}
              disabled={sending}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="chave-valor">{nameOfKey}</Label>
            <Input
              id="chave-valor"
              data-testid="conhecimento-chave-input"
              type="password"
              placeholder={WHERE_GET[providerLocal].placeholder}
              value={keyLocal}
              onChange={(e) => setKey(e.target.value)}
              disabled={sending}
              autoComplete="off"
            />
            <p className="text-xs text-text-muted">
              {t("You get it from")}{" "}
              <a
                href={WHERE_GET[providerLocal].url}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-foreground underline underline-offset-4"
              >
                {WHERE_GET[providerLocal].texto}
              </a>
              . {t("It's stored encrypted and never appears on screen again.")}
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={register}
              disabled={sending}
              data-testid="conhecimento-chave-salvar"
            >
              {sending ? t("Saving…") : t("Save key")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setOpening(false)} disabled={sending}>
              {t("Cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setOpening(true)}
            data-testid="conhecimento-cadastrar-chave"
          >
            <KeyRound className="mr-2 h-3.5 w-3.5" aria-hidden />
            {t("Register the key here")}
          </Button>
          <span className="text-xs text-text-muted">
            {t("or see all of them in")}{" "}
            <Link
              href="/app/ai/credentials"
              className="font-medium text-foreground underline underline-offset-4"
            >
              {t("AI › Credentials")}
            </Link>
          </span>
        </div>
      )}
    </Card>
  );
}

function ChangeOfProvider({
  atual: current,
  destino: destination,
  onTrocado: onSwitched,
}: {
  atual: KnowledgeBaseProvider;
  destino: KnowledgeBaseProvider | null;
  onTrocado: () => void;
}) {
  const t = useT();
  const [openLocal, setOpen] = useState(false);
  const [switching, setSwitching] = useState(false);

  async function switchLocal() {
    if (!destination) return;
    setSwitching(true);
    try {
      const r = await apiClient.put<{ data: { fila: { total: number; emitidos: number } | null } }>(
        "/api/v1/ai/knowledge/provedor",
        { provedor: destination },
      );
      const queue = r.data.fila;
      if (queue && queue.emitidos < queue.total) {
        toast.warning(
          t("Provider switched, but part of the material didn't enter the queue. Use “Prepare everything again”."),
        );
      } else if (!queue) {
        toast.warning(
          t("Provider switched, but the knowledge base didn't start rebuilding. Use “Prepare everything again”."),
        );
      } else {
        toast.success(t("Provider switched. The knowledge base is being rebuilt."));
      }
      setOpen(false);
      onSwitched();
    } catch (err) {
      showApiError(err);
    } finally {
      setSwitching(false);
    }
  }

  return (
    <span data-testid="conhecimento-provedor" className="flex w-full flex-wrap items-center gap-2">
      <span>
        {t("Who prepares the knowledge base:")}{" "}
        <span className="font-medium text-foreground">{NAME_OF_PROVIDER[current]}</span>.
      </span>
      {destination ? (
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-xs"
          onClick={() => setOpen(true)}
          data-testid="conhecimento-trocar-provedor"
        >
          {destination === "google" ? t("Switch to Google") : t("Switch to OpenAI")}
        </Button>
      ) : current === "openai" ? (
        <span>
          {t("To use Google, register its key in")}{" "}
          <Link
            href="/app/ai/credentials"
            className="font-medium text-foreground underline underline-offset-4"
          >
            {t("AI › Credentials")}
          </Link>
          .
        </span>
      ) : null}
      <AlertDialog open={openLocal} onOpenChange={(v) => !switching && setOpen(v)}>
        <AlertDialogContent data-testid="conhecimento-trocar-provedor-dialogo">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {destination === "google"
                ? t("Switching to Google rebuilds the entire knowledge base")
                : t("Switching to OpenAI rebuilds the entire knowledge base")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                "All the material is prepared again with the new provider. While that happens, the agent may not find what hasn't been rebuilt yet. The materials' text starts being sent to the new provider.",
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={switching}>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void switchLocal();
              }}
              disabled={switching}
              data-testid="conhecimento-trocar-provedor-confirmar"
            >
              {switching ? t("Switching…") : t("Switch and rebuild the knowledge base")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </span>
  );
}
