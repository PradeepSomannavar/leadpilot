"use client";

import { useState } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

interface Props {
  agentId: string;
  /** `ai_agents.config.aceita_comandos_celular` como está no banco (pode ser undefined). */
  inicial: unknown;
  disabled?: boolean;
  aoSalvar?: (ligado: boolean) => void;
}

/**
 * Cartão "Comandos pelo celular" na tela do AGENTE (C-076).
 *
 * Liga/desliga o reconhecimento de `#on`/`#off` enviados do celular vinculado.
 * É uma decisão de PRODUTO, e por isso mora na tela e não numa migration: o
 * comando é digitado no chat do CLIENTE, que pode vê-lo. Desligado (default), a
 * mensagem do operador apenas pausa a IA, como qualquer outra.
 */
export function ComandosDoCelular({ agentId, inicial, disabled, aoSalvar }: Props) {
  const t = useT();
  const [ligado, setLigado] = useState<boolean>(inicial === true);
  const [salvando, setSalvando] = useState(false);

  async function alternar(valor: boolean) {
    const anterior = ligado;
    setLigado(valor);
    setSalvando(true);
    try {
      await apiClient.patch(`/api/v1/ai/agents/${agentId}`, {
        config: { aceita_comandos_celular: valor },
      });
      toast.success(
        valor
          ? t("Commands from the phone turned on — effective starting with the next conversation.")
          : t("Commands from the phone turned off."),
      );
      aoSalvar?.(valor);
    } catch (err) {
      setLigado(anterior);
      showApiError(err);
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card className="space-y-3 p-4">
      <div>
        <h3 className="text-sm font-medium">{t("Commands from the phone")}</h3>
        <p className="text-xs text-muted-foreground">
          {t(
            "On, ANY message sent from the phone's WhatsApp pauses the AI in this conversation until someone sends #on — the pause doesn't expire on its own. #off pauses without needing to reply to the client. Off, #on and #off are just plain text, and replying from the phone pauses the AI only for a while.",
          )}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Switch
          id="aceita_comandos_celular"
          checked={ligado}
          onCheckedChange={alternar}
          disabled={disabled || salvando}
        />
        <Label htmlFor="aceita_comandos_celular">
          {t("Accept #on/#off sent from the phone")}
        </Label>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          "Note: the command is typed in the client's chat and may show up for them. It applies per conversation, and the pause only ends with #on or the “return to automatic” button.",
        )}
      </p>
    </Card>
  );
}
