"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

interface Props {
  agentId: string;
/** `ai_agents.config.voz_voice_id` as stored in the database (may be undefined). */
  inicial?: unknown;
  disabled?: boolean;
}

/**
 * Radix does not accept `value=""` on a `SelectItem`, and "" is exactly the
 * "no custom voice" state. The sentinel is for the SCREEN only:
 */
const HERDA = "__herda__";

/** "This agent's voice" card on the AGENT screen (issue #4228). */
export function VozDoAgente({ agentId, inicial, disabled }: Props) {
  const t = useT();
  const doAgente = typeof inicial === "string" ? inicial.trim() : "";
  const [vozDoAgente, setVozDoAgente] = useState(doAgente);
  const [vozDaOrg, setVozDaOrg] = useState("");
  const [vozes, setVozes] = useState<string[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    // A resposta pode chegar depois que a tela saiu: sem esta guarda, o setState
// late update ran outside React and became an unhandled rejection (verify in 1.108.0).
    let vivo = true;
    void (async () => {
      try {
        const res = await apiClient.get<{
          data: { voiceId: string | null; vozesDisponiveis: string[] };
        }>("/api/v1/ai/voz");
        if (!vivo) return;
        setVozDaOrg(res.data.voiceId ?? "");
        setVozes(res.data.vozesDisponiveis ?? []);
      } catch (err) {
// An incomplete response does not break the rest of the editor: without a list, the card is hidden.
        if (vivo) showApiError(err);
      } finally {
        if (vivo) setCarregando(false);
      }
    })();
    return () => {
      vivo = false;
    };
  }, []);

  async function escolher(valor: string) {
    const anterior = vozDoAgente;
    const nova = valor === HERDA ? "" : valor;
    setVozDoAgente(nova);
    setSalvando(true);
    try {
      await apiClient.patch(`/api/v1/ai/agents/${agentId}`, {
        config: { voz_voice_id: nova === "" ? null : nova },
      });
      toast.success(
        nova === ""
          ? t("This agent's voice: now uses the organization's voice.")
          : `${t("This agent's voice saved:")} ${nova}`,
      );
    } catch (err) {
      setVozDoAgente(anterior);
      showApiError(err);
    } finally {
      setSalvando(false);
    }
  }

  if (carregando || vozes.length === 0) return null;

// The saved voice is included in the list even if it is no longer in the credential
  // (voz apagada no ElevenLabs):
  const opcoes = [...new Set([...(vozDaOrg ? [vozDaOrg] : []), ...(vozDoAgente ? [vozDoAgente] : []), ...vozes])];
  const contrato = vozDaOrg === "" ? t("Organization voice") : `${t("Organization voice")} (${vozDaOrg})`;

  return (
    <Card className="space-y-3 p-4">
      <div>
        <h3 className="text-sm font-medium">{t("This agent's voice")}</h3>
        <p className="text-xs text-muted-foreground">
          {t(
            "Only applies with “Send a voice note” on. Without its own choice, the agent speaks with the organization's voice.",
          )}
        </p>
      </div>
      <div className="min-w-64 space-y-1">
        <Label htmlFor="voz_voice_id">{t("Which voice this agent uses")}</Label>
        <Select
          value={vozDoAgente === "" ? HERDA : vozDoAgente}
          onValueChange={(v) => void escolher(v)}
          disabled={disabled || salvando}
        >
          <SelectTrigger id="voz_voice_id" data-testid="voz-do-agente">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={HERDA}>{contrato}</SelectItem>
            {opcoes.map((id) => (
              <SelectItem key={id} value={id}>
                {id}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </Card>
  );
}
