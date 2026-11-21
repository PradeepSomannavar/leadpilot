"use client";

import * as React from "react";

/** QUEM É O CLIENTE DESTA MARCAÇÃO — e de ONDE ele veio. */
export type VinculoDaMarcacao = {
  /** `contacts.id`, ou "" para "compromisso pessoal, sem cliente". */
  contact: string;
  /** `conversations.id`, ou "" quando não há conversa vinculada. */
  conversation: string;
};

export const SEM_VINCULO: VinculoDaMarcacao = { contact: "", conversation: "" };

export function useVinculoDaMarcacao() {
  /**
   * O vínculo que a ROTA carrega. Ref, e não estado: mudá-lo não deve
   * redesenhar nem — pior — apagar o que a pessoa está preenchendo com o …
   */
  const daRota = React.useRef<VinculoDaMarcacao>(SEM_VINCULO);
  const [vinculo, setVinculo] = React.useState<VinculoDaMarcacao>(SEM_VINCULO);

  /**
   * A rota disse qual é o contexto da PÁGINA. Chamado a cada mudança de query,
   * inclusive quando ela deixa de trazer contexto — é essa chamada "vazia" que …
   */
  const registrarRota = React.useCallback((novo: VinculoDaMarcacao) => {
    daRota.current = novo;
    if (!novo.contact) return false;
    setVinculo(novo);
    return true;
  }, []);

  /**
   * O painel voltou ao estado neutro (abriu pelo botão, ou fechou sem
   * confirmar).
   */
  const reiniciar = React.useCallback(() => setVinculo(daRota.current), []);

  /** A pessoa escolheu à mão, dentro do painel. Morre no próximo `reiniciar`. */
  const escolher = React.useCallback((novo: VinculoDaMarcacao) => setVinculo(novo), []);

  return { vinculo, registrarRota, reiniciar, escolher };
}
