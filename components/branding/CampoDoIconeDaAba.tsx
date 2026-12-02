"use client";


import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { ICONE_DESENHADO } from "@/lib/branding/icone";
import { TAMANHO_MAXIMO_DO_LOGO } from "@/lib/branding/logo";
import { useT } from "@/hooks/i18n/useT";

interface Props {
  readonly iconeDaCamada: { readonly url: string | null };
}

const ERROR_IN_PORTUGUESE: Record<string, string> = {
  unauthenticated: "Your session expired. Sign in again to change the tab icon.",
  forbidden_role: "You don't have permission to change the tab icon.",
  mfa_required: "Confirm the second factor in this session and try again.",
  rate_limited: "Too many changes in a row. Try again in a few minutes.",
};

export function CampoDoIconeDaAba({ iconeDaCamada: iconOfLayer }: Props) {
  const t = useT();
  const router = useRouter();
  const entry = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);
  const [, startTransition] = useTransition();

  const [iconStored, setIconStored] = useState<string | null>(iconOfLayer.url);
  const [lastOfServer, setLastOfServer] = useState(iconOfLayer);
  if (iconOfLayer !== lastOfServer) {
    setLastOfServer(iconOfLayer);
    setIconStored(iconOfLayer.url);
  }

  async function urlOfResponse(response: Response): Promise<string | null | undefined> {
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
      ERROR_IN_PORTUGUESE[codeLocal] ??
        bodyLocal2?.error?.message ??
        "We couldn't change the tab icon right now.",
    );
  }

  async function send(file: File) {
    setSending(true);
    try {
      const bodyLocal3 = new FormData();
      bodyLocal3.set("escopo", "instalacao");
      bodyLocal3.set("peca", "icone");
      bodyLocal3.set("file", file);
      const responseLocal2 = await fetch("/api/v1/marca/logo", { method: "POST", body: bodyLocal3 });
      if (!responseLocal2.ok) {
        toast.error(await reasonOfFailure(responseLocal2));
        return;
      }
      toast.success(t("Tab icon updated."));
      const stored = await urlOfResponse(responseLocal2);
      if (stored !== undefined) setIconStored(stored);
      startTransition(() => router.refresh());
    } finally {
      setSending(false);
      if (entry.current) entry.current.value = "";
    }
  }

  async function remove() {
    setSending(true);
    try {
      const responseLocal3 = await fetch("/api/v1/marca/logo?escopo=instalacao&peca=icone", {
        method: "DELETE",
      });
      if (!responseLocal3.ok) {
        toast.error(await reasonOfFailure(responseLocal3));
        return;
      }
      toast.success(t("Tab icon removed."));
      const storedLocal = await urlOfResponse(responseLocal3);
      if (storedLocal !== undefined) setIconStored(storedLocal);
      startTransition(() => router.refresh());
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-2" data-campo-do-icone-da-aba="">
      <Label htmlFor="icone-da-aba">{t("App and browser icon")}</Label>
      <div className="flex flex-wrap items-center gap-3">
        <div
          data-previa-do-icone={iconStored ? "arquivo" : "desenhado"}
          className="flex size-10 shrink-0 items-center justify-center rounded-sm border border-border bg-surface"
        >
          {/* <img> e não next/image: a URL é do storage de quem hospeda, e o
            `next/image` exige allowlist de domínios fechada em BUILD. Sem
            arquivo, a prévia é o próprio ícone desenhado que a aba usa. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={iconStored ?? ICONE_DESENHADO}
            alt={t("Tab icon")}
            className="size-8 object-contain"
          />
        </div>
        <input
          ref={entry}
          id="icone-da-aba"
          type="file"
          accept="image/png,image/jpeg"
          disabled={sending}
          onChange={(e) => {
            const fileLocal = e.target.files?.[0];
            if (fileLocal) void send(fileLocal);
          }}
          className="max-w-xs text-sm file:mr-3 file:cursor-pointer file:rounded-sm file:border file:border-border file:bg-surface-elevated file:px-3 file:py-1.5 file:text-sm"
        />
        {iconStored ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => void remove()}
            disabled={sending}
          >
            {t("Remove icon")}
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-text-muted">
        {t("Square image, preferably 512×512 or larger. PNG or JPG, up to")}{" "}
        {Math.round(TAMANHO_MAXIMO_DO_LOGO / 1024)}{" "}
        {t(
          "KB. Used in the browser and in the installed app. Without a file, it keeps the brand's design.",
        )}
      </p>
    </div>
  );
}
