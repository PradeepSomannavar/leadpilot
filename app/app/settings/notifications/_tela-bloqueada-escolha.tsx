"use client";

import * as React from "react";
import { toast } from "sonner";

import {
  definirConteudoNaTelaBloqueada,
  type ErroTelaBloqueada,
} from "@/app/actions/settings/definirConteudoNaTelaBloqueada";
import { Card } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { LOCK_SCREEN_CONTENT_OPTIONS, type LockScreenContent } from "@/lib/schemas/settings";

const OPCOES: Record<LockScreenContent, { titulo: string; explicacao: string }> = {
  oculto: {
    titulo: "Hide everything",
    explicacao: "The alert only says something arrived. Neither the customer's name nor the message appears.",
  },
  nome: {
    titulo: "Show who sent it (recommended)",
    explicacao: "The customer's name and photo appear, but not what they wrote.",
  },
  nome_e_previa: {
    titulo: "Show who sent it and the message",
    explicacao: "The name, photo and the start of the message appear.",
  },
};

const ERROS: Record<ErroTelaBloqueada, string> = {
  invalido: "Invalid option.",
  sessao: "Your session expired. Sign in again.",
  somente_leitura: "Read-only or closed follow-up.",
  sem_empresa: "No active company.",
  sem_permissao: "Only an administrator can change this rule.",
  mfa: "Confirm two-step verification in this session.",
  falha: "I couldn't save that change right now.",
};

export function EscolhaDaTelaBloqueada({
  valorInicial,
  podeEditar,
}: {
  valorInicial: LockScreenContent;
  podeEditar: boolean;
}) {
  const t = useT();
  const [valor, setValor] = React.useState(valorInicial);
  const [salvando, startTransition] = React.useTransition();

  function escolher(novo: LockScreenContent) {
    const anterior = valor;
    setValor(novo);
    startTransition(async () => {
      const r = await definirConteudoNaTelaBloqueada(novo);
      if (r.ok) {
        toast.success(t("Saved"));
      } else {
        setValor(anterior);
        toast.error(t(ERROS[r.erro]));
      }
    });
  }

  return (
    <Card className="p-4" data-testid="tela-bloqueada">
      <h2 className="text-base font-semibold">{t("What alerts show outside the app")}</h2>
      <p className="mb-3 text-sm text-muted-foreground">
        {t(
          "Applies to the locked phone screen and computer notifications, for the whole company. Only administrators can change it.",
        )}
      </p>
      <fieldset className="space-y-3" disabled={!podeEditar || salvando}>
        <legend className="sr-only">{t("What alerts show outside the app")}</legend>
        {LOCK_SCREEN_CONTENT_OPTIONS.map((opcao) => (
          <label key={opcao} className="flex cursor-pointer items-start gap-3 text-sm">
            <input
              type="radio"
              name="tela-bloqueada"
              value={opcao}
              checked={valor === opcao}
              onChange={() => escolher(opcao)}
              className="mt-1"
              data-testid={`tela-bloqueada-${opcao}`}
            />
            <span>
              <span className="block font-medium">{t(OPCOES[opcao].titulo)}</span>
              <span className="block text-muted-foreground">{t(OPCOES[opcao].explicacao)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {!podeEditar ? (
        <p className="mt-3 text-xs text-muted-foreground">{t("An administrator decides.")}</p>
      ) : null}
    </Card>
  );
}
