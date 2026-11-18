"use client";

import * as React from "react";

import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { lerEscolhaNoEnvio, type EscolhaNoEnvio } from "@/lib/agenda/escolha-no-envio";

/**
 * #3813 — AS TRÊS RESPOSTAS PARA "E SE O CONTATO TIVER HORÁRIO MARCADO?".
 *
 * O componente nasceu dentro do editor de REGRAS (passo que envia) e agora serve
 * às duas superfícies que leem a mesma chave: o `config` do passo de automação e
 * o `followup` publicado do agente. Ele mora em `components/agenda/` porque
 * duplicá-lo daria duas telas que dizem a mesma coisa com palavras que divergem
 * no primeiro ajuste de texto — e a escolha é UMA (`lib/agenda/escolha-no-envio`).
 *
 * A ajuda de cada opção diz o EFEITO, não o nome do campo: quem lê isto é quem
 * descobriu que os parabéns saíram duas semanas atrasados.
 */
export const ESCOLHAS_DA_AGENDA: Array<{
  valor: EscolhaNoEnvio;
  rotulo: string;
  ajuda: string;
}> = [
  {
    valor: "adiar",
    rotulo: "Delay and send after the appointment",
    ajuda:
      "The message waits for the appointment to end and goes out right after. It's the usual behavior and what still applies for anyone who never changed this.",
  },
  {
    valor: "enviar",
    rotulo: "Send anyway",
    ajuda:
      "The message goes out right away, even with an appointment booked. Useful for after-appointment and birthday messages, which lose their meaning if they wait.",
  },
  {
    valor: "nao_enviar",
    rotulo: "Don't send",
    ajuda:
      "The message doesn't go out and the skip is recorded in Activity with the reason “contact with appointment booked”, so the team knows the automation passed.",
  },
];

export function EscolhaQuandoHaCompromisso({
  escolha,
  onChange,
  disabled,
}: {
  /** O valor JÁ lido com `lerEscolhaNoEnvio` — quem chama não reimplementa a leitura. */
  escolha: EscolhaNoEnvio;
  onChange: (escolha: EscolhaNoEnvio) => void;
  /**
   * Desligado quando o dono do envio está desligado (follow-up parado, por
   * exemplo): oferecer a escolha ali prometeria um efeito que não acontece.
   */
  disabled?: boolean;
}) {
  const t = useT();
  const grupo = React.useId();

  return (
    <div className="space-y-1">
      <Label id={`${grupo}-rotulo`}>{t("When the contact has an appointment booked")}</Label>
      <p className="text-xs text-muted-foreground">
        {t(
          "In any of the three, the contact's unsubscribe, the number's sending window and the daily limit still apply.",
        )}
      </p>
      <div role="radiogroup" aria-labelledby={`${grupo}-rotulo`} className="space-y-1">
        {ESCOLHAS_DA_AGENDA.map((opcao) => (
          <label
            key={opcao.valor}
            className="flex cursor-pointer items-start gap-2 rounded-md border p-3"
          >
            <input
              type="radio"
              name={grupo}
              value={opcao.valor}
              checked={escolha === opcao.valor}
              onChange={() => onChange(opcao.valor)}
              disabled={disabled}
              className="mt-1"
            />
            <span className="space-y-0.5">
              <span className="block text-sm font-medium">{t(opcao.rotulo)}</span>
              <span className="block text-xs text-muted-foreground">{t(opcao.ajuda)}</span>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

/**
 * Reexporta a leitura para quem já importa o componente e precisa do valor
 * tolerante (a chave ausente vale `adiar`): uma importação só, sem dois
 * caminhos para a mesma pergunta.
 */
export { lerEscolhaNoEnvio };
