"use client";
/**
 * Assinatura do emissor (#2066): a porta de `settings.assinatura_mensagens`.
 * Sem este cartão o recurso só ligava por SQL. A regra mora em
 * `lib/messaging/assinatura.ts`; a gravação, em `/api/v1/settings/assinatura`.
 */
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";

export interface AssinaturaConfig {
  humanos: boolean;
  ia: boolean;
  nome_ia: string;
  /** #3310: a IA assina com o nome de cada agente (desligado = `nome_ia`). */
  por_agente: boolean;
}

export function AssinaturaForm({ initial }: { initial: AssinaturaConfig }) {
  const t = useT();
  const [form, setForm] = useState(initial);
  const [salvo, setSalvo] = useState(initial);
  const [isPending, startTransition] = useTransition();
  const sujo = JSON.stringify(form) !== JSON.stringify(salvo);

  function salvar(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      try {
        await apiClient.patch("/api/v1/settings/assinatura", form);
        setSalvo(form);
        toast.success(t("Signature saved."));
      } catch (err) {
        toast.error(err instanceof Error ? t(err.message) : t("Couldn't save."));
      }
    });
  }

  const opcoes = [
    {
      chave: "humanos" as const,
      titulo: "Sign agents' messages",
      corpo: "Each agent appears under their own name, with capitalized initials.",
    },
    {
      chave: "ia" as const,
      titulo: "Sign the AI's messages",
      corpo: "The AI appears under the name below, never under an agent's name.",
    },
  ];

  return (
    <form onSubmit={salvar} className="flex max-w-3xl flex-col gap-4" data-testid="form-assinatura">
      <Card className="space-y-4 p-4">
        <div>
          <h2 className="text-sm font-semibold">{t("Show who is speaking in the message?")}</h2>
          <p className="text-xs text-muted-foreground">
            {t(
              "When on, the message sent to the client gets the speaker's name in bold on the line above. The CRM history keeps the text as it was written. Campaigns, reminders and token integrations are not signed.",
            )}
          </p>
        </div>
        {opcoes.map((o) => (
          <label key={o.chave} className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              data-testid={`assinatura-${o.chave}`}
              checked={form[o.chave]}
              disabled={isPending}
              onChange={(e) => setForm((f) => ({ ...f, [o.chave]: e.target.checked }))}
              className="mt-1 h-4 w-4 shrink-0 accent-primary"
            />
            <span className="space-y-1">
              <span className="block text-sm font-medium">{t(o.titulo)}</span>
              <span className="block text-xs text-muted-foreground">{t(o.corpo)}</span>
            </span>
          </label>
        ))}
        <div className="max-w-sm space-y-1">
          <Label htmlFor="assinatura-nome-ia">{t("AI name")}</Label>
          <Input
            id="assinatura-nome-ia"
            value={form.nome_ia}
            maxLength={120}
            disabled={isPending}
            onChange={(e) => setForm((f) => ({ ...f, nome_ia: e.target.value }))}
          />
          <p className="text-xs text-muted-foreground">{t("No asterisks or line breaks.")}</p>
        </div>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            data-testid="assinatura-por_agente"
            checked={form.por_agente}
            disabled={isPending || !form.ia}
            onChange={(e) => setForm((f) => ({ ...f, por_agente: e.target.checked }))}
            className="mt-1 h-4 w-4 shrink-0 accent-primary"
          />
          <span className="space-y-1">
            <span className="block text-sm font-medium">{t("Sign with each agent's name")}</span>
            <span className="block text-xs text-muted-foreground">
              {t(
                "When on, each AI message carries the name of the agent that wrote it, as registered for that agent. The AI name above is used for messages without an agent.",
              )}
            </span>
          </span>
        </label>
      </Card>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={isPending || !sujo}>
          {isPending ? t("Saving…") : t("Save signature")}
        </Button>
        {sujo ? <span className="text-xs text-muted-foreground">{t("There are unsaved changes.")}</span> : null}
      </div>
    </form>
  );
}
