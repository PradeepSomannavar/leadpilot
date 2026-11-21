"use client";

import { useCallback, useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { Button } from "@/components/ui/button";

/** O TETO DE ESPERA das telas de autenticação. */
export const TETO_DA_ESPERA_MS = 20_000;

/**
 * `redirect()` numa Server Action sinaliza por EXCEÇÃO, com `digest` começando
 * em "NEXT_REDIRECT" — é assim que o sucesso navega para `/app`.
 */
export function ehRedirecionamentoDoServidor(erro: unknown): boolean {
  const digest = (erro as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && digest.startsWith("NEXT_REDIRECT");
}

/** A promessa com teto. O temporizador é limpo quando a ação responde antes. */
export function comTetoDeEspera<T>(promessa: Promise<T>): Promise<T> {
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  const teto = new Promise<never>((_, rejeita) => {
    temporizador = setTimeout(() => rejeita(new Error("tempo_esgotado")), TETO_DA_ESPERA_MS);
  });
  return Promise.race([promessa, teto]).finally(() => clearTimeout(temporizador));
}

/** O envio com teto — a forma que todo formulário de autenticação usa. */
export function useEnvioComTeto() {
  const [pendente, setPendente] = useState(false);
  const [semResposta, setSemResposta] = useState(false);

  const enviar = useCallback(
    async <T,>(
      acao: () => Promise<T>,
      aoResponder: (res: T) => void,
      aoFicarSemResposta?: () => void,
    ) => {
      setPendente(true);
      setSemResposta(false);
      let res: T;
      try {
        res = await comTetoDeEspera(acao());
      } catch (erro) {
        if (ehRedirecionamentoDoServidor(erro)) return;
        setPendente(false);
        setSemResposta(true);
        aoFicarSemResposta?.();
        return;
      }
      setPendente(false);
      aoResponder(res);
    },
    [],
  );

  return { pendente, semResposta, enviar };
}

/** O que a tela diz quando a resposta não chegou no teto. */
export function AvisoSemResposta() {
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
