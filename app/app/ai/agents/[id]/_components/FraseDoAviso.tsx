"use client";

import { useState } from "react";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import {
  TETO_DA_FRASE_DO_AVISO,
  normalizarFraseDoAviso,
} from "@/lib/escalacao/frase-do-aviso-configurada";

interface Props {
  agentId: string;
/** `ai_agents.config.aviso_de_handoff` as stored in the database (may be undefined). */
  inicial?: unknown;
  disabled?: boolean;
}

/** "Handoff notice phrase" card on the AGENT screen (#3725, screen in #3816). */
export function FraseDoAviso({ agentId, inicial: initialValue, disabled }: Props) {
  const t = useT();
  const savedValue = typeof initialValue === "string" ? initialValue : "";
  const [frase, setFrase] = useState(savedValue);
  const [lastSaved, setLastSaved] = useState(savedValue);
  const [saving, setSaving] = useState(false);

  const unchanged = frase.trim() === lastSaved.trim();

  async function save() {
    const cleanValue = frase.replace(/\s+/g, " ").trim();
// An empty phrase restores the default; any other value must pass runtime
// validation before becoming a PATCH.
    if (cleanValue !== "" && normalizarFraseDoAviso(cleanValue) === null) {
      toast.error(
        t("The sentence must be between 3 and 320 characters, with at least one letter or number."),
      );
      return;
    }
    setSaving(true);
    try {
      await apiClient.patch(`/api/v1/ai/agents/${agentId}`, {
        config: { aviso_de_handoff: cleanValue === "" ? null : cleanValue },
      });
      setFrase(cleanValue);
      setLastSaved(cleanValue);
      toast.success(
        cleanValue === ""
          ? t("Custom sentence removed — the customer goes back to reading the default notice.")
          : t("Notice sentence saved — it applies to the next handoff notice."),
      );
    } catch (err) {
      showApiError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-3 p-4">
      <div>
        <h3 className="text-sm font-medium">{t("Handoff notice sentence")}</h3>
        <p className="text-xs text-muted-foreground">
          {t(
            "It's what the customer reads when the agent hands the conversation to a person. Leave empty to use the default sentence.",
          )}
        </p>
      </div>
      <div className="space-y-1">
        <Label htmlFor="aviso_de_handoff">{t("Handoff notice sentence")}</Label>
        <Input
          id="aviso_de_handoff"
          value={frase}
          onChange={(e) => setFrase(e.target.value)}
          placeholder={t("E.g.: I've already called someone from the team — we'll get back to you shortly.")}
          disabled={disabled || saving}
        />
        {/* Intentionally no `maxLength`: saving checks the limit with the SAME
            function as the runtime. `maxLength` would hide excess text (silently
            truncating pasted content), leaving the owner wondering why the sentence
            changed by itself. */}
        <p className="text-xs text-muted-foreground">
          {frase.length > TETO_DA_FRASE_DO_AVISO
            ? t("The sentence exceeds the 320-character limit.")
            : `${frase.length}/${TETO_DA_FRASE_DO_AVISO}`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="sm"
          onClick={save}
          disabled={disabled || saving || unchanged}
        >
          {t("Save sentence")}
        </Button>
        <p className="text-xs text-muted-foreground">{t("Empty = the product's default sentence.")}</p>
      </div>
    </Card>
  );
}
