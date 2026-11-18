"use client";

import { useState } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { DEFAULT_SENTIMENT_THRESHOLD } from "@/lib/ai/prompts/sentiment";

interface Props {
  agentId: string;
  /** `ai_agents.config.sentiment_threshold` como está no banco (pode ser undefined). */
  inicial?: unknown;
  disabled?: boolean;
}

/**
 * Cartão "Limiar de sentimento" na tela do AGENTE (issue #2209).
 *
 * O worker já lia `config.sentiment_threshold` — o campo não estava em
 * formulário nenhum e o schema do PATCH o descartava, então a única forma de
 * mexer no limiar era SQL direto no banco (foi o contorno medido numa
 * instalação de advocacia, onde uma frase que só descrevia o problema
 * disparava a passagem para humano). Aqui a porta pública daquela chave:
 * mesma rota PATCH que os demais campos de `config`, gravada e relida na hora.
 *
 * Salva no `onBlur` (e no Enter, que chama o blur), não a cada tecla: um PATCH
 * por dígito encheia a fila de requisições de quem só estava conferindo o
 * número. Sem botão próprio de salvar — o valor vale assim que o campo perde o
 * foco, e o erro de digitação cai no toast, sem gravar nada.
 */
export function LimiarDeSentimento({ agentId, inicial, disabled }: Props) {
  const t = useT();
  const gravado = typeof inicial === "number" ? inicial : DEFAULT_SENTIMENT_THRESHOLD;
  const [texto, setTexto] = useState(String(gravado));
  const [ultimoSalvo, setUltimoSalvo] = useState(gravado);
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    const bruto = texto.trim().replace(",", ".");
    const nota = Number(bruto);
    if (bruto === "" || !Number.isFinite(nota) || nota < 0 || nota > 1) {
      setTexto(String(ultimoSalvo));
      toast.error(t("Enter a value between 0 and 1."));
      return;
    }
    if (nota === ultimoSalvo) {
      setTexto(String(ultimoSalvo));
      return;
    }
    setSalvando(true);
    try {
      await apiClient.patch(`/api/v1/ai/agents/${agentId}`, {
        config: { sentiment_threshold: nota },
      });
      setUltimoSalvo(nota);
      setTexto(String(nota));
      toast.success(t("Sentiment threshold saved — it applies from the next classified sentiment."));
    } catch (err) {
      setTexto(String(ultimoSalvo));
      showApiError(err);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card className="space-y-3 p-4">
      <div>
        <h3 className="text-sm font-medium">{t("Sentiment threshold")}</h3>
        <p className="text-xs text-muted-foreground">
          {t(
            "Below this score the mood is considered closed and the conversation is handed to a person. Someone who only describes the problem that brought them here hasn't annoyed anyone, so that account shouldn't cost a handoff to a human.",
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="sentiment_threshold">{t("Minimum sentiment score, from 0 to 1")}</Label>
          <Input
            id="sentiment_threshold"
            type="number"
            inputMode="decimal"
            step={0.05}
            min={0}
            max={1}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onBlur={salvar}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            disabled={disabled || salvando}
            className="w-28"
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {`${t("Default")}: ${DEFAULT_SENTIMENT_THRESHOLD}`}
        </p>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          "A higher score sends more conversations to a person; a lower one lets only strong hostility trigger the handoff.",
        )}
      </p>
      <p className="text-xs text-muted-foreground">
        {t(
          "In niches where every contact arrives as a complaint — law, healthcare, technical support — describing the problem isn't irritation. What triggers the handoff is hostility toward the support, threats or an aggressive demand to talk to a person.",
        )}
      </p>
    </Card>
  );
}
