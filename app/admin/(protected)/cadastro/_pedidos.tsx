"use client";

import { useState, useTransition } from "react";

import { decideRegistrationRequest } from "@/app/actions/registration/decide";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA } from "@/lib/auth/recusa-de-escrita-de-admin";
import type { PedidoPendente } from "@/lib/auth/registration-requests";

const ERROS: Record<string, string> = {
  ...MENSAGEM_DA_RECUSA_DE_ESCRITA,
  not_found: "This request has already been decided.",
  account_unavailable: "The account for this request no longer exists or hasn't confirmed its email yet.",
};

/**
 * A fila do modo `com_aprovacao` (migration 0383). Aprovar cria a empresa e
 * torna quem pediu administrador dela; recusar é final para aquela conta.
 * Depois da decisão a action revalida a página, e a linha some da lista.
 */
export function PedidosPendentes({ pedidos }: { pedidos: PedidoPendente[] }) {
  const t = useT();
  const [erro, setErro] = useState<string | null>(null);
  const [emCurso, startTransition] = useTransition();

  function decidir(requestId: string, decision: "approve" | "reject") {
    setErro(null);
    startTransition(async () => {
      const r = await decideRegistrationRequest({ requestId, decision });
      if (!r.ok) setErro(t(ERROS[r.error] ?? "Couldn't save. Try again in a moment."));
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("Requests awaiting approval")}</CardTitle>
        <CardDescription>
          {t("Approving creates the company and makes the requester its administrator.")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {pedidos.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("No requests waiting.")}</p>
        )}
        {pedidos.map((pedido) => (
          <div
            key={pedido.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
          >
            <div className="min-w-0 space-y-0.5">
              <p className="truncate font-medium">{pedido.organizationName}</p>
              <p className="truncate text-sm text-muted-foreground">{pedido.email ?? "—"}</p>
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={emCurso}
                onClick={() => decidir(pedido.id, "reject")}
              >
                {t("Decline")}
              </Button>
              <Button size="sm" disabled={emCurso} onClick={() => decidir(pedido.id, "approve")}>
                {t("Approve")}
              </Button>
            </div>
          </div>
        ))}
        {erro && (
          <p className="text-sm text-destructive" role="alert">
            {erro}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
