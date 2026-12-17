"use client";

import { useCallback, useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";

export const WAIT_CAP_MS = 20_000;

export function isServerRedirect(error: unknown): boolean {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && digest.startsWith("NEXT_REDIRECT");
}

export function withWaitCap<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, rejects) => {
    timer = setTimeout(() => rejects(new Error("tempo_esgotado")), WAIT_CAP_MS);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

export function useSubmitWithTimeout() {
  const [pending, setPending] = useState(false);
  const [withoutResponse, setWithoutResponse] = useState(false);

  const send = useCallback(
    async <T,>(
      action: () => Promise<T>,
      onReply: (res: T) => void,
      onStayWithoutResponse?: () => void,
    ) => {
      setPending(true);
      setWithoutResponse(false);
      let res: T;
      try {
        res = await withWaitCap(action());
      } catch (errorLocal) {
        if (isServerRedirect(errorLocal)) return;
        setPending(false);
        setWithoutResponse(true);
        onStayWithoutResponse?.();
        return;
      }
      setPending(false);
      onReply(res);
    },
    [],
  );

  return { pendente: pending, semResposta: withoutResponse, enviar: send };
}

export function NoReplyNotice() {
  const t = useT();
  return (
    <div
      role="alert"
      className="space-y-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      <p>{t("We didn't receive the server's response. Reload the page to try again.")}</p>
      <Button type="button" variant="link" onClick={() => window.location.reload()}>
        {t("Reload the page")}
      </Button>
    </div>
  );
}
