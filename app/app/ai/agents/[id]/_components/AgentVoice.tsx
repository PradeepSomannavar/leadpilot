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
const INHERIT = "__herda__";

/** "This agent's voice" card on the AGENT screen (issue #4228). */
export function AgentVoice({ agentId, inicial: initialValue, disabled }: Props) {
  const t = useT();
  const initialAgentVoice = typeof initialValue === "string" ? initialValue.trim() : "";
  const [agentVoice, setAgentVoice] = useState(initialAgentVoice);
  const [orgVoice, setOrgVoice] = useState("");
  const [voices, setVoices] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // The response may arrive after the screen has closed: without this guard, setState
// late update ran outside React and became an unhandled rejection (verify in 1.108.0).
    let vivo = true;
    void (async () => {
      try {
        const res = await apiClient.get<{
          data: { voiceId: string | null; vozesDisponiveis: string[] };
        }>("/api/v1/ai/voice");
        if (!vivo) return;
        setOrgVoice(res.data.voiceId ?? "");
        setVoices(res.data.vozesDisponiveis ?? []);
      } catch (err) {
// An incomplete response does not break the rest of the editor: without a list, the card is hidden.
        if (vivo) showApiError(err);
      } finally {
        if (vivo) setLoading(false);
      }
    })();
    return () => {
      vivo = false;
    };
  }, []);

  async function choose(value: string) {
    const previous = agentVoice;
    const newVoice = value === INHERIT ? "" : value;
    setAgentVoice(newVoice);
    setSaving(true);
    try {
      await apiClient.patch(`/api/v1/ai/agents/${agentId}`, {
        config: { voz_voice_id: newVoice === "" ? null : newVoice },
      });
      toast.success(
        newVoice === ""
          ? t("This agent's voice: now uses the organization's voice.")
          : `${t("This agent's voice saved:")} ${newVoice}`,
      );
    } catch (err) {
      setAgentVoice(previous);
      showApiError(err);
    } finally {
      setSaving(false);
    }
  }

  if (loading || voices.length === 0) return null;

// The saved voice is included in the list even if it is no longer in the credential
  // (voice deleted in ElevenLabs):
  const options = [...new Set([...(orgVoice ? [orgVoice] : []), ...(agentVoice ? [agentVoice] : []), ...voices])];
  const contrato = orgVoice === "" ? t("Organization voice") : `${t("Organization voice")} (${orgVoice})`;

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
          value={agentVoice === "" ? INHERIT : agentVoice}
          onValueChange={(v) => void choose(v)}
          disabled={disabled || saving}
        >
          <SelectTrigger id="voz_voice_id" data-testid="voz-do-agente">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={INHERIT}>{contrato}</SelectItem>
            {options.map((id) => (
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
