import { headers } from "next/headers";
import { env } from "@/lib/env";

export async function PublicEnvScript({
  marca,
}: {
  readonly marca: { readonly name: string; readonly logoUrl: string | null };
}) {
  await headers();

  const payload = JSON.stringify({
    NEXT_PUBLIC_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    // Exposto pro Sentry do browser respeitar o opt-out (SENTRY_DSN=off) em runtime,
    SENTRY_DSN: env.SENTRY_DSN,
    APP_NAME: marca.name,
    APP_LOGO_URL: marca.logoUrl ?? "",
    JITSI_SERVER_URL: env.JITSI_SERVER_URL,
  })
    // Evita quebrar o </script> se algum valor contiver a sequência.
    .replace(/</g, "\\u003c");

  return (
    <script
      dangerouslySetInnerHTML={{ __html: `window.__PUBLIC_ENV__=${payload};` }}
    />
  );
}
