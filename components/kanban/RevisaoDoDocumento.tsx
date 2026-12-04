"use client";

import { useCallback, useEffect, useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";


interface Proposal {
  id: string;
  campo: string;
  rotulo: string;
  tipo?: string;
  opcoes?: { value: string; label: string }[];
  valor_atual: unknown;
  valor_proposto: unknown;
  trecho: string | null;
  documento: { id: string; nome: string; url: string } | null;
  expires_at: string;
}

interface Props {
  leadId: string;
  podeDecidir: boolean;
  aoDecidir?: (confirmed: CampoConfirmadoDoDocumento) => void;
}

export interface CampoConfirmadoDoDocumento {
  leadId: string;
  campo: string;
  valor: unknown;
}

function valueToDisplay(valueLocal: unknown): string {
  if (valueLocal === null || valueLocal === undefined) return "—";
  if (Array.isArray(valueLocal)) return valueLocal.map((v) => String(v)).join(", ");
  if (typeof valueLocal === "boolean") return valueLocal ? "Yes" : "No";
  if (typeof valueLocal === "number") return valueLocal.toLocaleString();
  return String(valueLocal);
}

function valueEditable(valueLocal2: unknown): string {
  if (valueLocal2 === null || valueLocal2 === undefined) return "";
  if (Array.isArray(valueLocal2)) return valueLocal2.map((v) => String(v)).join(", ");
  if (typeof valueLocal2 === "boolean") return valueLocal2 ? "true" : "false";
  return String(valueLocal2);
}

export function RevisaoDoDocumento({ leadId, podeDecidir: canDecide, aoDecidir: onDecide }: Props) {
  const t = useT();
  const [items, setItems] = useState<Proposal[] | null>(null);
  const [errorLocal, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [correction, setCorrection] = useState<Record<string, string>>({});

  const load = useCallback(async (preserveError = false) => {
    try {
      const r = await fetch(`/api/v1/leads/${leadId}/field-proposals`, { cache: "no-store" });
      if (!r.ok) throw new Error("falhou");
      const body = (await r.json()) as { data: { propostas: Proposal[] } };
      setItems(body.data.propostas);
      if (!preserveError) setError(null);
    } catch {
      setError(t("We couldn't load the document data right now."));
    }
  }, [leadId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(id: string, decision: "accept" | "dismiss"): Promise<void> {
    setBusy(id);
    setError(null);
    const typed = correction[id];
    const proposal = (items ?? []).find((p) => p.id === id);
    const valueLocal3 =
      typed !== undefined && proposal && typed !== valueEditable(proposal.valor_proposto)
        ? typed
        : undefined;
    try {
      const r = await fetch(`/api/v1/leads/${leadId}/field-proposals/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, ...(valueLocal3 !== undefined ? { valor: valueLocal3 } : {}) }),
      });
      if (!r.ok) {
        const body = (await r.json().catch(() => null)) as { error?: { message?: string } } | null;
        setError(
          body?.error?.message
            ? t(body.error.message)
            : t("Couldn't record the decision."),
        );
        await load(true);
        return;
      }
      setCorrection((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
      const confirmation = decision === "accept"
        ? (await r.json()) as { data: { campo: string; valor: unknown } }
        : null;
      await load();
      if (confirmation) onDecide?.({ leadId, ...confirmation.data });
    } catch {
      setError(t("Couldn't record the decision."));
    } finally {
      setBusy(null);
    }
  }

  if (!errorLocal && (items === null || items.length === 0)) return null;

  return (
    <div
      data-peca="revisao-do-documento"
      className="mb-4 rounded-md border border-warning-fg/30 bg-warning-bg/40 p-3"
    >
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium">{t("Data read from the document")}</p>
        <Badge variant="warning">
          {items?.length ?? 0} {t("awaiting you")}
        </Badge>
      </div>
      <p className="mb-3 text-xs text-text-muted">
        {t("Nothing has been saved to the card yet. Check the document excerpt and decide field by field.")}
      </p>

      {errorLocal && <p className="mb-3 text-sm text-error-fg">{errorLocal}</p>}

      <ul className="space-y-3">
        {(items ?? []).map((p) => (
          <li key={p.id} data-proposta={p.campo} className="rounded-md border bg-background p-3">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-xs uppercase tracking-wide text-text-muted">{p.rotulo}</span>
              <span className="font-medium">{valueToDisplay(p.valor_proposto)}</span>
              <span className="text-xs text-text-muted">
                ({t("today:")} {valueToDisplay(p.valor_atual)})
              </span>
            </div>

            {p.trecho && (
              <blockquote className="mt-2 border-l-2 pl-3 text-sm text-text-muted">
                “{p.trecho}”
              </blockquote>
            )}

            {p.documento && (
              <a
                href={p.documento.url}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-block text-xs text-text-muted underline-offset-2 hover:text-text hover:underline"
              >
                {t("Open the document")}: {p.documento.nome}
              </a>
            )}

            {canDecide && (
              <div className="mt-3 space-y-2">
                <Input
                  aria-label={`${t("Correct")} ${p.rotulo}`}
                  value={correction[p.id] ?? valueEditable(p.valor_proposto)}
                  onChange={(e) =>
                    setCorrection((currentLocal) => ({ ...currentLocal, [p.id]: e.target.value }))
                  }
                  disabled={busy === p.id}
                  className="h-8 text-sm"
                />
                <div className="flex gap-2">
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
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
