import { env } from "@/lib/env";

export function webhookSignatureEnforcementFloor(): boolean {
  return env.WAHA_WEBHOOK_REQUIRE_SIGNATURE === "true";
}
