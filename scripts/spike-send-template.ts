



import { graphBaseUrl } from "@/lib/channels/meta/graph-base";
import { buildComponents, missingSlots } from "@/lib/channels/meta/build-components";
import { deriveTemplateContract, describeAddress } from "@/lib/channels/meta/template-contract";

const TEMPLATE = "jaspers_market_order_confirmation_v1";
const TO = process.env.META_TEST_RECIPIENT ?? "5531998966398";

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`env ausente: ${name}`);
  return v;
}



const BASE = graphBaseUrl();
const TOKEN = env("META_SYSTEM_USER_TOKEN");

async function graph(path: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(`${BASE}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
  });
  return res.json();
}

async function main(): Promise<void> {

  const list = (await graph(
    `${env("META_WABA_ID")}/message_templates?limit=50`,
  )) as { data?: { name: string; language: string; parameter_format?: string }[] };
  const raw = list.data?.find((t) => t.name === TEMPLATE);
  if (!raw) throw new Error(`template ${TEMPLATE} não está na WABA`);

  const contract = deriveTemplateContract(raw as Parameters<typeof deriveTemplateContract>[0]);
  console.info(`\n━━ contrato derivado de ${contract.name} (${contract.language})`);
  for (const s of contract.slots) {
    console.info(`   ${describeAddress(s.address).padEnd(12)} {{${s.key}}}  ${s.expects}`);
  }

  const values = { "1": "Rafael", "2": "DESK-001", "3": "30/07" };
  console.info(`   missingSlots com os 3 valores: ${missingSlots(contract, values).length}`);

  const components = buildComponents(contract, values);
  console.info(`\n   components[] montado:\n${JSON.stringify(components, null, 2)}`);

  const envelope = {
    messaging_product: "whatsapp",
    to: TO,
    type: "template",
    template: { name: contract.name, language: { code: contract.language }, components },
  };
  const phone = env("META_PHONE_NUMBER_ID");


  console.info(`\n━━ ENVIO 1 — payload de buildComponents (3 de 3 parâmetros)`);
  const ok = await graph(`${phone}/messages`, {
    method: "POST",
    body: JSON.stringify(envelope),
  });
  console.info(JSON.stringify(ok, null, 2));



  const incomplete = structuredClone(envelope);
  const body = incomplete.template.components.find((c) => c.type === "body");
  if (!body || !("parameters" in body)) throw new Error("componente body sumiu");
  const removed = body.parameters.pop();
  console.info(
    `\n━━ ENVIO 2 — o MESMO payload com 1 parâmetro removido à mão: ${JSON.stringify(removed)}`,
  );
  console.info(
    `   (buildComponents se recusaria: missingSlots aponta ` +
      `${missingSlots(contract, { "1": values["1"], "2": values["2"] }).map((s) => `{{${s.key}}}`).join(", ")})`,
  );
  const errorLocal = await graph(`${phone}/messages`, {
    method: "POST",
    body: JSON.stringify(incomplete),
  });
  console.info(JSON.stringify(errorLocal, null, 2));
}

main().catch((e: unknown) => {
  console.error(e);
  process.exitCode = 1;
});
