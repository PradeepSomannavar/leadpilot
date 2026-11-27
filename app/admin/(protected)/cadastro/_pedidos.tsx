"use client";

import { useState, useTransition } from "react";

import { decideRegistrationRequest } from "@/app/actions/registration/decide";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { MENSAGEM_DA_RECUSA_DE_ESCRITA } from "@/lib/auth/recusa-de-escrita-de-admin";
import type { PedidoPendente } from "@/lib/auth/registration-requests";

const ERRORS: Record<string, string> = {
  ...MENSAGEM_DA_RECUSA_DE_ESCRITA,
  not_found: "This request has already been decided.",
  account_unavailable: "The account for this request no longer exists or hasn't confirmed its email yet.",
};

/**
 * The queue for `com_aprovacao` mode (migration 0383). Approval creates the
 * company and makes the requester its administrator.
 */
export function PedidosPendentes({ pedidos: requests }: { pedidos: PedidoPendente[] }) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const [inProgress, startTransition] = useTransition();

  function decide(requestId: string, decision: "approve" | "reject") {
    setError(null);
    startTransition(async () => {
      const r = await decideRegistrationRequest({ requestId, decision });
      if (!r.ok) setError(t(ERRORS[r.error] ?? "Couldn't save. Try again in a moment."));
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
        {requests.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("No requests waiting.")}</p>
        )}
        {requests.map((request) => (
          <div
            key={request.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4"
          >
            <div className="min-w-0 space-y-0.5">
              <p className="truncate font-medium">{request.organizationName}</p>
              <p className="truncate text-sm text-muted-foreground">{request.email ?? "—"}</p>
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={inProgress}
                onClick={() => decide(request.id, "reject")}
              >
                {t("Decline")}
              </Button>
              <Button size="sm" disabled={inProgress} onClick={() => decide(request.id, "approve")}>
                {t("Approve")}
              </Button>
            </div>
          </div>
        ))}
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
