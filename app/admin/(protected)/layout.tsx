import type { ReactNode } from "react";
import { requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { AdminShell } from "@/components/admin/AdminShell";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import { modulosLigados } from "@/lib/instalacao/modulos";
import { instalacaoSemSmtp } from "@/lib/email/estado";
import { createAdminClient } from "@/lib/supabase/admin";

export default async function ProtectedAdminLayout({ children }: { children: ReactNode }) {
  const { user } = await requirePlatformAdmin();
  // Mesmo padrão de `app/app/layout.tsx`: o idioma envolve a árvore inteira e
  // recebe o código PRONTO.
  const locale = (user.user_metadata?.locale as string | undefined) ?? null;
  // Duas leituras da INSTALAÇÃO, em paralelo, no layout:
  const [modulos, semSmtp] = await Promise.all([
    modulosLigados(createAdminClient()),
    instalacaoSemSmtp(),
  ]);
  return (
    <IdiomaProvider locale={locale}>
      <AdminShell userEmail={user.email ?? ""} modulosLigados={modulos} semSmtp={semSmtp}>
        {children}
      </AdminShell>
    </IdiomaProvider>
  );
}
