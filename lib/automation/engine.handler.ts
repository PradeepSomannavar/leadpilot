import { createAdminClient } from "@/lib/supabase/admin";
import type { EventHandler } from "@/lib/event-log/dispatcher";
import { canalDoEventoDesativado } from "@/lib/channels/desativado";
import { AUTOMATION_CONSUMER_KEY, runAutomationForEvent } from "@/lib/automation/engine";
import { TRIGGER_EVENTS } from "@/lib/schemas/webhooks";
// Importa os executores para que se registrem (side-effect imports — Tasks 9-11):
import "@/lib/automation/actions/register-all";

export const automationRulesHandler: EventHandler = {
  key: AUTOMATION_CONSUMER_KEY,
  naOrgParada: "pula",
  // Assina EXATAMENTE o que a tela deixa escolher. Enquanto esta lista era
  // escrita à mão ao lado de `TRIGGER_EVENTS`, um gatilho novo podia existir no …
  events: [...TRIGGER_EVENTS],
  async handle(row) {
    const admin = createAdminClient();
    // Canal DESATIVADO (#2329) — o vazamento DE VERDADE desta issue:
    if (await canalDoEventoDesativado(admin, row.organization_id, row.payload)) {
      return {
        consumer_key: AUTOMATION_CONSUMER_KEY,
        status: "skipped",
        detail: "canal_desativado",
      };
    }
    return runAutomationForEvent(admin, row);
  },
};
