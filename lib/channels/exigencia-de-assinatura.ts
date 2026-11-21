/** O PISO DA INSTALAÇÃO PARA "EXIGIR ASSINATURA NO WEBHOOK" — dentro da cerca. */
import { env } from "@/lib/env";

/** O `.env` desta instalação exige assinatura em todo webhook de entrada? */
export function pisoDeExigenciaDeAssinaturaNoWebhook(): boolean {
  return env.WAHA_WEBHOOK_REQUIRE_SIGNATURE === "true";
}
