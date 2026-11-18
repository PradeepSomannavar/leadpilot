"use client";

import { useEffect, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";

const ERROR_MESSAGES: Record<string, string> = {
  not_configured: "Integration not set up — set the credentials in .env.local.",
  invalid_state: "The authorization session expired. Try again.",
  missing_code: "Incomplete response from Nuvemshop — code missing.",
  token_exchange_failed: "Couldn't exchange the code for the access token.",
  invalid_token_response: "Unexpected response from Nuvemshop.",
  network_error: "Network failure contacting Nuvemshop.",
  encrypt_failed: "Failed to encrypt the token. Check NUVEMSHOP_OAUTH_ENCRYPTION_KEY.",
  db_upsert_failed: "Failed to save the integration in the database.",
};

export function StatusToast() {
  const t = useT();
  const params = useSearchParams();
  const router = useRouter();
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;
    const ok = params.get("ok");
    const error = params.get("error");
    if (!ok && !error) return;
    handled.current = true;

    if (ok) {
      toast.success(t("Nuvemshop connected successfully."));
    } else if (error) {
      toast.error(t(ERROR_MESSAGES[error] ?? `Erro: ${error}`));
    }

    // Strip the query params so reload doesn't replay the toast.
    router.replace("/app/integrations/nuvemshop");
  }, [params, router, t]);

  return null;
}
