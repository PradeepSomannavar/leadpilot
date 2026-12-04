"use client";
import { format } from "date-fns";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { listarAcessosMcpDoContato, revogarAcessoMcpDoContato } from "@/app/actions/agents/acessosMcpDoContato";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import type { AcessoDoContato } from "@/lib/mcp/servidor-externo/do-agente/credencial";

export function AcessosMcpDoContato({ contactId }: { contactId: string }) {
  const t = useT();
  const [accesses, setAccesses] = useState<AcessoDoContato[] | null>(null);
  const [visible, setVisible] = useState(true);
  const [revoking, setRevoking] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await listarAcessosMcpDoContato(contactId).catch(() => ({ ok: false as const }));
    if (!r.ok) {
      setVisible(false);
      return;
    }
    setAccesses(r.data);
  }, [contactId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function revoke(id: string) {
    setRevoking(id);
    try {
      const r = await revogarAcessoMcpDoContato(contactId, id);
      if (!r.ok) {
        toast.error(t("Could not revoke the access."));
        return;
      }
      toast.success(
        r.data.revogadaNoTerceiro
          ? t("Access revoked in the external system and deleted here.")
          : t("Access deleted here. The external system did not confirm the revocation."),
      );
      await load();
    } finally {
      setRevoking(null);
    }
  }

  if (!visible) return null;
  return (
    <Card className="space-y-3 p-4" data-testid="acessos-mcp-do-contato">
      <div>
        <h2 className="text-lg font-semibold">{t("Access to external systems")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("Accounts in other systems that this customer authorized the agent to access through the conversation.")}
        </p>
      </div>
      {accesses === null ? <p className="text-sm text-muted-foreground">{t("Loading…")}</p> : null}
      {accesses !== null && accesses.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="sem-acessos-mcp">
          {t("No active access.")}
        </p>
      ) : null}
      {accesses && accesses.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {accesses.map((a) => (
            <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-border p-3" data-testid={`acesso-mcp-${a.id}`}>
              <div className="space-y-0.5 text-sm">
                <p className="font-medium">{a.servidorNome}</p>
                <p className="text-xs text-muted-foreground">
                  {t("Since")} {format(new Date(a.desde), "dd/MM/yyyy HH:mm")}
                  {a.ultimoUso ? ` · ${t("last used")} ${format(new Date(a.ultimoUso), "dd/MM/yyyy HH:mm")}` : ""}
                  {a.revogarApos ? ` · ${t("revocation scheduled")} ${format(new Date(a.revogarApos), "dd/MM/yyyy HH:mm")}` : ""}
                </p>
                {a.escopos.length > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {t("Scopes")}: <code>{a.escopos.join(" ")}</code>
                  </p>
                ) : null}
              </div>
              <Button size="sm" variant="destructive" disabled={revoking !== null} onClick={() => void revoke(a.id)} data-testid={`revogar-acesso-${a.id}`}>
                {revoking === a.id ? t("Revoking…") : t("Revoke")}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
