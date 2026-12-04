"use client";

import * as React from "react";

export type VinculoDaMarcacao = {
  contact: string;
  conversation: string;
};

export const SEM_VINCULO: VinculoDaMarcacao = { contact: "", conversation: "" };

export function useVinculoDaMarcacao() {
  const fromRoute = React.useRef<VinculoDaMarcacao>(SEM_VINCULO);
  const [link, setLink] = React.useState<VinculoDaMarcacao>(SEM_VINCULO);

  const registerRoute = React.useCallback((newValue: VinculoDaMarcacao) => {
    fromRoute.current = newValue;
    if (!newValue.contact) return false;
    setLink(newValue);
    return true;
  }, []);

  const restart = React.useCallback(() => setLink(fromRoute.current), []);

  const choose = React.useCallback((newValue: VinculoDaMarcacao) => setLink(newValue), []);

  return { vinculo: link, registrarRota: registerRoute, reiniciar: restart, escolher: choose };
}
