import { slotKey } from "@/lib/channels/meta/build-components";
import type { ParamSlot, TemplateContract } from "@/lib/channels/meta/template-contract";

export type MidiaDoCabecalho = { type: "image" | "video" | "document"; link: string };

export interface ParametrosDoParceiro {
  templateParams: string[];
  headerMedia?: MidiaDoCabecalho;
  templateButtonParams?: { index: number; subType: "url" | "copy_code"; value: string }[];
}

const MEDIA = new Set(["image", "video", "document"]);

function group(slot: ParamSlot): number {
  switch (slot.address.kind) {
    case "header":
      return 0;
    case "body":
      return 1;
    case "button":
      return 2;
    default:
      return 3;
  }
}

function indexOfButton(slot: ParamSlot): number {
  return slot.address.kind === "button" ? slot.address.index : 0;
}

export function parametrosDoParceiro(
  contract: TemplateContract | null,
  values: Record<string, string>,
): ParametrosDoParceiro {
  if (contract === null) {
    return {
      templateParams: Object.keys(values)
        .filter((k) => /^\d+$/.test(k))
        .sort((a, b) => Number(a) - Number(b))
        .map((k) => values[k] ?? ""),
    };
  }

  const sorted = contract.slots
    .map((slot, position) => ({ slot, posicao: position }))
    .sort(
      (a, b) =>
        group(a.slot) - group(b.slot) ||
        indexOfButton(a.slot) - indexOfButton(b.slot) ||
        a.posicao - b.posicao,
    )
    .map((x) => x.slot);

  const templateParams: string[] = [];
  const templateButtonParams: NonNullable<ParametrosDoParceiro["templateButtonParams"]> = [];
  let headerMedia: MidiaDoCabecalho | undefined;

  for (const slot of sorted) {
    if (slot.address.kind === "card") continue;
    const valueLocal = (values[slotKey(slot.address, slot.key)] ?? "").trim();

    if (slot.address.kind === "header" && MEDIA.has(slot.expects)) {
      if (valueLocal) headerMedia = { type: slot.expects as MidiaDoCabecalho["type"], link: valueLocal };
      continue;
    }
    if (slot.address.kind === "button" && slot.expects === "coupon_code") {
      if (valueLocal) templateButtonParams.push({ index: slot.address.index, subType: "copy_code", value: valueLocal });
      continue;
    }
    templateParams.push(valueLocal);
  }

  return {
    templateParams,
    ...(headerMedia ? { headerMedia } : {}),
    ...(templateButtonParams.length > 0 ? { templateButtonParams } : {}),
  };
}
