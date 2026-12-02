import { slotKey } from "./build-components";
import type { TemplateContract } from "./template-contract";

const MEDIA = new Set(["image", "video", "document"]);

export type MesclaDeValores =
  | { ok: true; valores: Record<string, string> }
  | { ok: false; motivo: "chave_nao_e_midia"; chave: string }
  | { ok: false; motivo: "link_invalido"; chave: string };

function isLinkPublicValue(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && u.hostname.length > 0;
  } catch {
    return false;
  }
}

export function mesclarValoresSalvos(
  contract: TemplateContract,
  currentItems: Record<string, unknown>,
  newLocal: Record<string, string>,
): MesclaDeValores {
  const keysOfMedia = new Set(
    contract.slots.filter((s) => MEDIA.has(s.expects)).map((s) => slotKey(s.address, s.key)),
  );

  const values: Record<string, string> = {};
  for (const [keyLocal, valueLocal] of Object.entries(currentItems)) {
    if (keysOfMedia.has(keyLocal) && typeof valueLocal === "string") values[keyLocal] = valueLocal;
  }

  for (const [keyLocal2, raw] of Object.entries(newLocal)) {
    if (!keysOfMedia.has(keyLocal2)) return { ok: false, motivo: "chave_nao_e_midia", chave: keyLocal2 };
    const valueLocal2 = raw.trim();
    if (valueLocal2 === "") {
      delete values[keyLocal2];
      continue;
    }
    if (!isLinkPublicValue(valueLocal2)) return { ok: false, motivo: "link_invalido", chave: keyLocal2 };
    values[keyLocal2] = valueLocal2;
  }

  return { ok: true, valores: values };
}
