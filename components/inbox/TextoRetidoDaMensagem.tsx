"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";

/** O botão **Ver texto retido** da mensagem que o CONTATO apagou (#4500). */
type Estado = "oculto" | "verificando" | "revelado" | "negado" | "indisponivel";

export function TextoRetidoDaMensagem({ mensagemId }: { mensagemId: string }) {
  const t = useT();
  const [estado, setEstado] = useState<Estado>("oculto");
  const [texto, setTexto] = useState<string | null>(null);

  const revelar = async () => {
    setEstado("verificando");
    try {
      const resposta = await fetch(`/api/v1/messages/${mensagemId}/texto-retido`, {
        method: "POST",
        headers: { accept: "application/json" },
      });
      const corpo = (await resposta.json().catch(() => null)) as
        | { data?: { texto?: unknown } }
        | null;
      const revelado = corpo?.data?.texto;
      if (resposta.ok && typeof revelado === "string" && revelado.trim()) {
        setTexto(revelado);
        setEstado("revelado");
        return;
      }
      // 403 é a única resposta que significa "perfil não autorizado"; qualquer
      // outra (409, 500, rede) é indisponibilidade, não recusa.
      setEstado(resposta.status === 403 ? "negado" : "indisponivel");
    } catch {
      setEstado("indisponivel");
    }
  };

  if (estado === "revelado" && texto) {
    return (
      <p
        data-testid="texto-retido"
        className="whitespace-pre-wrap wrap-anywhere border-t border-current/20 pt-1 leading-snug"
      >
        {texto}
      </p>
    );
  }

  if (estado === "verificando") {
    return (
      <p role="status" className="text-[11px] italic leading-snug opacity-80">
        {t("Checking permission…")}
      </p>
    );
  }

  if (estado === "negado") {
    return (
      <p role="status" className="text-[11px] italic leading-snug opacity-80">
        {t("You don't have permission to see this text")}
      </p>
    );
  }

  if (estado === "indisponivel") {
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
      onClick={() => void revelar()}
    >
      {t("View withheld text")}
    </Button>
  );
}
