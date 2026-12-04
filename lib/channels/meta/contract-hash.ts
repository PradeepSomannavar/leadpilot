import { createHash } from "node:crypto";

import { deriveTemplateContract } from "./template-contract";

type MetaComponents = Parameters<typeof deriveTemplateContract>[0]["components"];

export function hashContract(components: unknown, parameterFormat?: string): string {
  const contract = deriveTemplateContract({
    name: "",
    language: "",
    parameter_format: parameterFormat,
    components: components as MetaComponents,
  });
  const canonical = JSON.stringify({
    parameterFormat: contract.parameterFormat,
    slots: contract.slots.map((s) => [s.address, s.key, s.expects]),
  });
  return createHash("sha256").update(canonical).digest("hex");
}
