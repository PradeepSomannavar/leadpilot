"use client";


import { useRef, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ajustarLogo } from "@/lib/branding/ajuste-de-logo";
import { melhorFrenteSobre } from "@/lib/branding/contraste";
import { lonaDoNavegador } from "@/lib/branding/lona-do-navegador";
import { TAMANHO_MAXIMO_DO_LOGO } from "@/lib/branding/logo";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";
import { useT } from "@/hooks/i18n/useT";

function surface(theme: "claro" | "escuro"): string {
  const found = REGUA_DO_PRODUTO[theme].base.find((b) => b.chave === "--color-surface");
  return found?.hex ?? REGUA_DO_PRODUTO[theme].base[0]?.hex ?? "#ffffff";
}

const SURFACE_LIGHT = surface("claro");
const SURFACE_DARK = surface("escuro");

export type EscopoDoLogo = "instalacao" | "organizacao";

interface Props {
  readonly escopo: EscopoDoLogo;
  readonly logoDaCamada: { readonly url: string | null; readonly escuraUrl?: string | null };
  readonly logoHerdado: string | null;
  readonly logoEscuroHerdado?: string | null;
  readonly origemDoHerdado: string;
  readonly nomeEmVigor: string;
}

const ERROR_IN_PORTUGUESE: Record<string, string> = {
  unauthenticated: "Your session expired. Sign in again to change the logo.",
  forbidden_role: "You don't have permission to change this logo.",
  forbidden_tenant: "No active company in this session.",
  mfa_required: "Confirm the second factor in this session and try again.",
  rate_limited: "Too many changes in a row. Try again in a few minutes.",
};

const REASON_OF_LIMIT =
  "The logo needs to be up to 512 KB. A larger file goes entirely to the browser on every page.";

export function CampoDeLogo({
  escopo: scope,
  logoDaCamada: logoOfLayer,
  logoHerdado: logoInherited,
  logoEscuroHerdado: logoDarkInherited,
  origemDoHerdado: sourceOfInherited,
  nomeEmVigor: nameInEffect,
}: Props) {
  const t = useT();
  const router = useRouter();
  const entry = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);
  /** Marcador de HIDRATAÇÃO, lido pelo e2e antes de `setInputFiles`. */
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [, startTransition] = useTransition();

  const [logoStored, setLogoStored] = useState<string | null>(logoOfLayer.url);
  const [logoDarkStored, setLogoDarkStored] = useState<string | null>(
    logoOfLayer.escuraUrl ?? null,
  );
  const [lastOfServer, setLastOfServer] = useState(logoOfLayer);
  if (logoOfLayer !== lastOfServer) {
    setLastOfServer(logoOfLayer);
    setLogoStored(logoOfLayer.url);
    setLogoDarkStored(logoOfLayer.escuraUrl ?? null);
  }

  const inEffect = logoStored ?? logoInherited;
  const escuroEmVigor = logoDarkStored ?? (logoStored ? null : logoDarkInherited);

  async function logoOfResponse(response: Response): Promise<string | null | undefined> {
    const bodyLocal = (await response.json().catch(() => null)) as {
      data?: { logo_url?: string | null };
    } | null;
    return bodyLocal?.data?.logo_url;
  }

  async function reasonOfFailure(responseLocal: Response): Promise<string> {
    const bodyLocal2 = (await responseLocal.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    const codeLocal = bodyLocal2?.error?.code ?? "";
    return t(
      ERROR_IN_PORTUGUESE[codeLocal] ?? bodyLocal2?.error?.message ?? "Couldn't change the logo right now.",
    );
  }

  async function send(fileChosen: File, themeLocal: "claro" | "escuro" = "claro") {
    setSending(true);
    try {
      const { arquivo: file, recusar: reject } = await ajustarLogo(fileChosen, lonaDoNavegador);
      if (reject) {
        toast.error(t(REASON_OF_LIMIT));
        return;
      }

      const bodyLocal3 = new FormData();
      bodyLocal3.set("escopo", scope);
      bodyLocal3.set("tema", themeLocal);
      bodyLocal3.set("file", file);
      const responseLocal2 = await fetch("/api/v1/marca/logo", { method: "POST", body: bodyLocal3 });
      if (!responseLocal2.ok) {
        toast.error(await reasonOfFailure(responseLocal2));
        return;
      }
      toast.success(t("Logo updated."));
      const stored = await logoOfResponse(responseLocal2);
      if (stored !== undefined) {
        if (themeLocal === "escuro") setLogoDarkStored(stored);
        else setLogoStored(stored);
      }
      startTransition(() => router.refresh());
    } finally {
      setSending(false);
      if (entry.current) entry.current.value = "";
    }
  }

  async function remove(themeLocal2: "claro" | "escuro" = "claro") {
    setSending(true);
    try {
      const responseLocal3 = await fetch(`/api/v1/marca/logo?escopo=${scope}&tema=${themeLocal2}`, {
        method: "DELETE",
      });
      if (!responseLocal3.ok) {
        toast.error(await reasonOfFailure(responseLocal3));
        return;
      }
      toast.success(t("Logo removed."));
      const storedLocal = await logoOfResponse(responseLocal3);
      if (storedLocal !== undefined) {
        if (themeLocal2 === "escuro") setLogoDarkStored(storedLocal);
        else setLogoStored(storedLocal);
      }
      startTransition(() => router.refresh());
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      className="space-y-4"
      data-campo-de-logo={scope}
      data-hidratado={hydrated ? "" : undefined}
    >
      <div className="space-y-2">
        <Label htmlFor={`logo-${scope}`}>{t("Logo")}</Label>
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={entry}
            id={`logo-${scope}`}
            type="file"
            accept="image/png,image/jpeg"
            disabled={sending}
            onChange={(e) => {
              const fileLocal = e.target.files?.[0];
              if (fileLocal) void send(fileLocal);
            }}
            className="max-w-xs text-sm file:mr-3 file:cursor-pointer file:rounded-sm file:border file:border-border file:bg-surface-elevated file:px-3 file:py-1.5 file:text-sm"
          />
          {logoStored ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void remove()}
              disabled={sending}
            >
              {t("Remove")}
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-text-muted">
          {t("PNG or JPG, up to")} {Math.round(TAMANHO_MAXIMO_DO_LOGO / 1024)}{" "}
          {t(
            "KB. Prefer a transparent background. SVG is not accepted: it can run code when opened directly from the image's address.",
          )}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor={`logo-escuro-${scope}`}>{t("Logo for dark theme (optional)")}</Label>
        <div className="flex flex-wrap items-center gap-3">
          <input
            id={`logo-escuro-${scope}`}
            type="file"
            accept="image/png,image/jpeg"
            disabled={sending}
            onChange={(e) => {
              const fileLocal2 = e.target.files?.[0];
              if (fileLocal2) void send(fileLocal2, "escuro");
              e.target.value = "";
            }}
            className="max-w-xs text-sm file:mr-3 file:cursor-pointer file:rounded-sm file:border file:border-border file:bg-surface-elevated file:px-3 file:py-1.5 file:text-sm"
          />
          {logoDarkStored ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void remove("escuro")}
              disabled={sending}
            >
              {t("Remove dark logo")}
            </Button>
          ) : null}
        </div>
        <p className="text-xs text-text-muted">
          {t(
            "Use a version that's readable on a dark background. It appears without a white frame. Without it, the default logo keeps the contrast protection. PNG or JPG, up to 512 KB.",
          )}
        </p>
      </div>

      <div className="space-y-2">
        <p className="text-sm text-text-muted">
          {logoStored
            ? t("How the logo looks in the system's two appearances:")
            : `${t("With no logo of its own, the system uses the logo")} ${t(sourceOfInherited)}. ${t("Here's how it looks:")}`}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              { rotulo: t("Light appearance"), fundo: SURFACE_LIGHT },
              { rotulo: t("Dark appearance"), fundo: SURFACE_DARK },
            ] as const
          ).map(({ rotulo: label, fundo: background }) => (
            <div key={label} className="space-y-1">
              <div
                data-previa-do-logo={label === t("Light appearance") ? "claro" : "escuro"}
                className="flex h-24 items-center justify-center rounded-sm border border-border px-4"
                style={{ backgroundColor: background }}
              >
                {(label === t("Dark appearance") ? escuroEmVigor || inEffect : inEffect) ? (
                  <span
                    className={
                      label === t("Dark appearance") && !escuroEmVigor
                        ? "rounded-md bg-white px-2 py-1 shadow-sm"
                        : undefined
                    }
                  >
                    {/* <img> e não next/image pelo mesmo motivo da barra lateral e da
                      tela de acesso: a URL é do projeto de quem hospeda, e
                      `next/image` exige allowlist de domínios fechada em BUILD — a
                      imagem pré-buildada do self-host recusaria o domínio do
                      operador. Altura fixa e largura livre para não distorcer arte
                      de proporção desconhecida. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={
                        (label === t("Dark appearance") ? escuroEmVigor || inEffect : inEffect) ??
                        undefined
                      }
                      alt={nameInEffect}
                      className="max-h-12 w-auto max-w-full object-contain"
                    />
                  </span>
                ) : (
                  <span
                    className="text-sm font-semibold tracking-tight"
                    style={{ color: melhorFrenteSobre(background) }}
                  >
                    {nameInEffect}
                  </span>
                )}
              </div>
              <p className="text-xs text-text-muted">{t(label)}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
