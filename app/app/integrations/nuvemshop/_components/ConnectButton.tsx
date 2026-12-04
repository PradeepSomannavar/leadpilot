"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { connectNuvemshop } from "@/app/actions/integrations/connectNuvemshop";
import { disconnectNuvemshop } from "@/app/actions/integrations/disconnectNuvemshop";
import { useT } from "@/hooks/i18n/useT";
import { goToMfaChallenge } from "@/lib/auth/ir-ao-desafio-de-mfa";

const CONNECT_ERRORS: Record<string, string> = {
  auth_required: "Log in to connect.",
  no_active_org: "No active organization.",
  forbidden: "Only admins can connect integrations.",
  not_configured: "Integration not set up — set the credentials in .env.local.",
};

const DISCONNECT_ERRORS: Record<string, string> = {
  auth_required: "Log in to disconnect.",
  no_active_org: "No active organization.",
  forbidden: "Apenas admins podem desconectar.",
  not_connected: "Integration isn't connected.",
  db_error: "Database failure while disconnecting.",
};

export function ConnectButton({ disabled }: { disabled?: boolean }) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      onClick={() =>
        startTransition(async () => {
          const res = await connectNuvemshop();
          // Server Action redirects on success — we only get a result on failure.
          if (res && !res.ok) {
            if (res.error === "mfa_required") return goToMfaChallenge();
            toast.error(t(CONNECT_ERRORS[res.error] ?? `Erro: ${res.error}`));
          }
        })
      }
      disabled={disabled || pending}
    >
      {pending ? t("Redirecting…") : t("Connect with Nuvemshop")}
    </Button>
  );
}

export function DisconnectButton() {
  const t = useT();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="outline"
      onClick={() =>
        startTransition(async () => {
          const res = await disconnectNuvemshop();
          if (res.ok) {
            toast.success(t("Nuvemshop disconnected."));
          } else if (res.error === "mfa_required") {
            goToMfaChallenge();
          } else {
            toast.error(t(DISCONNECT_ERRORS[res.error] ?? `Erro: ${res.error}`));
          }
        })
      }
      disabled={pending}
    >
      {pending ? t("Disconnecting…") : t("Disconnect")}
    </Button>
  );
}
