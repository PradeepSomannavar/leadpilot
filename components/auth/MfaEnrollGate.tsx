"use client";

import { useState } from "react";

import { useT } from "@/hooks/i18n/useT";
import { MfaEnrollModal } from "@/components/auth/MfaEnrollModal";

/**
 * Full-viewport blocker shown to users (admin / platform_admin) who haven't
 * enrolled MFA yet.
 */
export function MfaEnrollGate({
  enrolled,
  children,
}: {
  enrolled: boolean;
  children: React.ReactNode;
}) {
  const t = useT();
  const [blocking] = useState(!enrolled);

  if (!blocking) return <>{children}</>;

  return (
    <div className="fixed inset-0 z-40 bg-background">
      <div className="absolute inset-0 flex items-center justify-center p-4">
        <p className="text-sm text-muted-foreground">
          {t("Setting up two-factor authentication...")}
        </p>
      </div>
      <MfaEnrollModal />
    </div>
  );
}
