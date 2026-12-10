import type { ReactNode } from "react";
import { requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { AdminShell } from "@/components/admin/AdminShell";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import { enabledModules as loadEnabledModules } from "@/lib/installation/modules";
import { installationWithoutSmtp } from "@/lib/email/state";
import { createAdminClient } from "@/lib/supabase/admin";

export default async function ProtectedAdminLayout({ children }: { children: ReactNode }) {
  const { user } = await requirePlatformAdmin();
  // Same pattern as `app/app/layout.tsx`: the language provider wraps the entire
  // tree and receives the READY value.
  const locale = (user.user_metadata?.locale as string | undefined) ?? null;
  // Two parallel reads for the INSTALLATION in the layout:
  const [enabledModules, withoutSmtp] = await Promise.all([
    loadEnabledModules(createAdminClient()),
    installationWithoutSmtp(),
  ]);
  return (
    <IdiomaProvider locale={locale}>
      <AdminShell userEmail={user.email ?? ""} modulosLigados={enabledModules} semSmtp={withoutSmtp}>
        {children}
      </AdminShell>
    </IdiomaProvider>
  );
}
