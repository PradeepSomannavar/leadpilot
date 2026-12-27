



import { createAdminClient } from "@/lib/supabase/admin";
import { graphVersion } from "@/lib/graph-version";
import { sendTemplate } from "@/lib/channels/meta/send-template";

const TEMPLATE = "deskcomm_prova_webhook_0088";
const LANGUAGE = "pt_BR";
const DESTINATION = "5531998966398";

async function main() {
  const db = createAdminClient();

  const { data: row, error } = await db
    .from("meta_templates")
    .select("name, language, status, contract_hash, components")
    .eq("name", TEMPLATE)
    .eq("language", LANGUAGE)
    .maybeSingle();

  if (error || !row) throw new Error(`espelho sem ${TEMPLATE}: ${error?.message ?? "nenhuma linha"}`);

  console.info(`espelho: ${row.name} (${row.language}) status=${row.status}`);
  console.info(`hash vigente: ${String(row.contract_hash).slice(0, 16)}…`);

  const result = await sendTemplate({
    phoneNumberId: process.env.META_PHONE_NUMBER_ID ?? "",
    token: process.env.META_SYSTEM_USER_TOKEN ?? "",
    graphVersion: graphVersion(),
    to: DESTINATION,
    binding: {
      name: row.name,
      language: row.language,


      contractHash: row.contract_hash,
      values: { "1": "Rafael", "2": "AT-0088" },
    },
    current: {
      name: row.name,
      language: row.language,
      contractHash: row.contract_hash,
      status: row.status,
      components: row.components,
    },
  });

  console.info("resultado:", JSON.stringify(result));
}

void main();
