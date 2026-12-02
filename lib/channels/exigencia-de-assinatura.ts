import { env } from "@/lib/env";

export function pisoDeExigenciaDeAssinaturaNoWebhook(): boolean {
  return env.WAHA_WEBHOOK_REQUIRE_SIGNATURE === "true";
}
