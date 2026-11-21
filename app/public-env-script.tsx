import { headers } from "next/headers";
import { env } from "@/lib/env";

/** Injeta a config pública do Supabase em runtime, antes do JS da app rodar. */
export async function PublicEnvScript({
  marca,
}: {
  /**
   * A marca da INSTALAÇÃO já resolvida (banco acima, `.env` embaixo). Quem
   * resolve é o layout raiz;
   */
  readonly marca: { readonly name: string; readonly logoUrl: string | null };
}) {
  await headers();

  const payload = JSON.stringify({
    NEXT_PUBLIC_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    // Exposto pro Sentry do browser respeitar o opt-out (SENTRY_DSN=off) em runtime,
    // sem rebuild. DSN não é segredo. Ver lib/sentry/dsn.ts.
    SENTRY_DSN: env.SENTRY_DSN,
    // Marca da instalação (white-label): os client components (Sidebar, AdminSidebar)
    // leem daqui. Não são segredo — já aparecem na tela. Ver lib/branding.ts.
    APP_NAME: marca.name,
    // `?? ""` e não `?? null`: do outro lado da fronteira quem lê é
    // `resolveBranding` (lib/branding.ts), que trata string vazia como ausência …
    APP_LOGO_URL: marca.logoUrl ?? "",
    // Servidor de videochamada (Jitsi, #2440): URL pública, não segredo, e
    // precisa ser do RUNTIME pelo mesmo motivo da marca — self-hoster roda …
    JITSI_SERVER_URL: env.JITSI_SERVER_URL,
  })
    // Evita quebrar o </script> se algum valor contiver a sequência.
    .replace(/</g, "\\u003c");

  return (
    <script
      // Conteúdo derivado de env do servidor (não de input do usuário).
      dangerouslySetInnerHTML={{ __html: `window.__PUBLIC_ENV__=${payload};` }}
    />
  );
}
