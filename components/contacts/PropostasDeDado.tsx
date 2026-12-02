"use client";

import { useCallback, useEffect, useState } from "react";
import { useT } from "@/hooks/i18n/useT";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";


interface Proposal {
  id: string;
  campo: string;
  valor_proposto: string;
  valor_anterior: string | null;
  trecho: string | null;
  expires_at: string;
}

const NAME_OF_FIELD: Record<string, string> = {
  email: "Email",
  name: "Name",
  phone_number: "Phone",
  birthdate: "Date of birth",
};

function valueToDisplay(field: string, value: string): string {
  return field === "birthdate" ? value.split("-").reverse().join("/") : value;
}

interface Props {
  contactId: string;
  podeDecidir: boolean;
  aoDecidir?: () => void;
}

export function PropostasDeDado({ contactId, podeDecidir: canDecide, aoDecidir: onDecide }: Props) {
  const t = useT();
  const [itemsLocal, setItems] = useState<Proposal[] | null>(null);
  const [errorLocal, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/v1/contacts/${contactId}/proposals`, { cache: "no-store" });
      if (!r.ok) throw new Error("falhou");
      const body = (await r.json()) as { data: { items: Proposal[] } };
      setItems(body.data.items);
      setError(null);
    } catch {
      setError(t("Couldn't load suggestions right now."));
    }
  }, [contactId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(id: string, decision: "accept" | "dismiss"): Promise<void> {
    setBusy(id);
    setError(null);
    try {
      const r = await fetch(`/api/v1/contacts/${contactId}/proposals/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      if (!r.ok) {
        const body = (await r.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(body?.error?.message ? t(body.error.message) : t("Couldn't record the decision."));
        await load();
        return;
      }
      await load();
      if (decision === "accept") onDecide?.();
    } catch {
      setError(t("Couldn't record the decision."));
    } finally {
      setBusy(null);
    }
  }

  if (!errorLocal && (itemsLocal === null || itemsLocal.length === 0)) return null;
  if (!canDecide && (itemsLocal === null || itemsLocal.length === 0)) return null;

  return (
    <Card className="border-warning-fg/30 bg-warning-bg/40 p-4">
      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-sm font-semibold">{t("The assistant heard this in the conversation")}</h2>
        <Badge variant="warning">{itemsLocal?.length ?? 0} {t("awaiting you")}</Badge>
      </div>
      <p className="mb-3 text-xs text-muted-foreground">
        {t("Nothing has been saved yet. Review what the person wrote and decide.")}
      </p>

      {errorLocal && <p className="mb-3 text-sm text-error-fg">{errorLocal}</p>}

      <ul className="space-y-3">
        {(itemsLocal ?? []).map((p) => (
          <li key={p.id} className="rounded-md border bg-background p-3">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-xs uppercase tracking-wide text-muted-foreground">
                {t(NAME_OF_FIELD[p.campo] ?? p.campo)}
              </span>
              <span className="font-medium">{valueToDisplay(p.campo, p.valor_proposto)}</span>
              {p.valor_anterior && (
                <span className="text-xs text-muted-foreground">
                  ({t("today:")} {valueToDisplay(p.campo, p.valor_anterior)})
                </span>
              )}
            </div>

            {p.trecho && (
              <blockquote className="mt-2 border-l-2 pl-3 text-sm text-muted-foreground">
                “{p.trecho}”
              </blockquote>
            )}

            {canDecide && (
              <div className="mt-3 flex gap-2">
                <Button
                  size="sm"
                  disabled={busy === p.id}
                  onClick={() => void decide(p.id, "accept")}
                >
                  {busy === p.id ? t("Saving…") : t("That's correct, save")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy === p.id}
                  onClick={() => void decide(p.id, "dismiss")}
                >
                  {t("Discard")}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
