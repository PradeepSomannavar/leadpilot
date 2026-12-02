"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";

type State = "oculto" | "verificando" | "revelado" | "negado" | "indisponivel";

export function TextoRetidoDaMensagem({ mensagemId: messageId }: { mensagemId: string }) {
  const t = useT();
  const [state, setState] = useState<State>("oculto");
  const [text, setText] = useState<string | null>(null);

  const reveal = async () => {
    setState("verificando");
    try {
      const response = await fetch(`/api/v1/messages/${messageId}/texto-retido`, {
        method: "POST",
        headers: { accept: "application/json" },
      });
      const body = (await response.json().catch(() => null)) as
        | { data?: { texto?: unknown } }
        | null;
      const revealed = body?.data?.texto;
      if (response.ok && typeof revealed === "string" && revealed.trim()) {
        setText(revealed);
        setState("revelado");
        return;
      }
      setState(response.status === 403 ? "negado" : "indisponivel");
    } catch {
      setState("indisponivel");
    }
  };

  if (state === "revelado" && text) {
    return (
      <p
        data-testid="texto-retido"
        className="whitespace-pre-wrap wrap-anywhere border-t border-current/20 pt-1 leading-snug"
      >
        {text}
      </p>
    );
  }

  if (state === "verificando") {
    return (
      <p role="status" className="text-[11px] italic leading-snug opacity-80">
        {t("Checking permission…")}
      </p>
    );
  }

  if (state === "negado") {
    return (
      <p role="status" className="text-[11px] italic leading-snug opacity-80">
        {t("You don't have permission to see this text")}
      </p>
    );
  }

  if (state === "indisponivel") {
    return (
      <p role="status" className="text-[11px] italic leading-snug opacity-80">
        {t("Text not available")}
      </p>
    );
  }

  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="h-6 px-2 text-[11px]"
      onClick={() => void reveal()}
    >
      {t("View withheld text")}
    </Button>
  );
}
