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
/** `ai_agents.config.aceita_comandos_celular` as stored in the database (may be undefined). */
  inicial: unknown;
  disabled?: boolean;
  aoSalvar?: (enabled: boolean) => void;
}

/** "Commands from mobile" card on the AGENT screen (C-076). */
export function ComandosDoCelular({ agentId, inicial: initialValue, disabled, aoSalvar: onSave }: Props) {
  const t = useT();
  const [enabled, setEnabled] = useState<boolean>(initialValue === true);
  const [saving, setSaving] = useState(false);

  async function toggle(value: boolean) {
    const previous = enabled;
    setEnabled(value);
    setSaving(true);
    try {
      await apiClient.patch(`/api/v1/ai/agents/${agentId}`, {
        config: { aceita_comandos_celular: value },
      });
      toast.success(
        value
          ? t("Commands from the phone turned on — effective starting with the next conversation.")
          : t("Commands from the phone turned off."),
      );
      onSave?.(value);
    } catch (err) {
      setEnabled(previous);
      showApiError(err);
    } finally {
      setSaving(false);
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
          checked={enabled}
          onCheckedChange={toggle}
          disabled={disabled || saving}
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
