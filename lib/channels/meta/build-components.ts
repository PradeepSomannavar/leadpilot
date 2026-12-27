import type {
  ParamSlot,
  SlotAddress,
  SlotExpects,
  TemplateContract,
} from "./template-contract";
import { describeAddress } from "./template-contract";

export type MetaSendParameter =
  | { type: "text"; text: string; parameter_name?: string }
  | { type: "image"; image: { link: string } }
  | { type: "video"; video: { link: string } }
  | { type: "document"; document: { link: string } }
  | { type: "coupon_code"; coupon_code: string };

export type MetaSendComponent =
  | { type: "header" | "body"; parameters: MetaSendParameter[] }
  | { type: "button"; sub_type: string; index: string; parameters: MetaSendParameter[] }
  | { type: "carousel"; cards: { card_index: number; components: MetaSendComponent[] }[] };

export function slotKey(address: SlotAddress, key: string): string {
  return addressPrefix(address) + key;
}

function addressPrefix(a: SlotAddress): string {
  switch (a.kind) {
    case "body":
      return "";
    case "header":
      return "header:";
    case "button":
      return `button${a.index}:`;
    case "card":
      return `card${a.cardIndex}:${addressPrefix(a.inner)}`;
  }
}

export function missingSlots(
  contract: TemplateContract,
  values: Record<string, string>,
): ParamSlot[] {
  return contract.slots.filter((s) => !(values[slotKey(s.address, s.key)] ?? "").trim());
}

function parameterFor(slot: ParamSlot, value: string, named: boolean): MetaSendParameter {
  const expects: SlotExpects = slot.expects;
  switch (expects) {
    case "text":
    case "url_suffix":
      return named && expects === "text"
        ? { type: "text", parameter_name: slot.key, text: value }
        : { type: "text", text: value };
    case "image":
      return { type: "image", image: { link: value } };
    case "video":
      return { type: "video", video: { link: value } };
    case "document":
      return { type: "document", document: { link: value } };
    case "coupon_code":
      return { type: "coupon_code", coupon_code: value };
    default:
      throw new Error(
        `buildComponents: slot ${describeAddress(slot.address)} expects '${expects}', which this builder doesn't know how to build yet`,
      );
  }
}

function componentsForLeafSlots(
  slots: ParamSlot[],
  values: Record<string, string>,
  named: boolean,
): MetaSendComponent[] {
  const header: MetaSendParameter[] = [];
  const body: MetaSendParameter[] = [];
  const buttons = new Map<number, { subType: string; parameters: MetaSendParameter[] }>();

  for (const slot of slots) {
    const address = slot.address.kind === "card" ? slot.address.inner : slot.address;
    const param = parameterFor(slot, values[slotKey(slot.address, slot.key)]!, named);
    if (address.kind === "header") header.push(param);
    else if (address.kind === "body") body.push(param);
    else {
      const entry = buttons.get(address.index) ?? { subType: address.subType, parameters: [] };
      entry.parameters.push(param);
      buttons.set(address.index, entry);
    }
  }

  const out: MetaSendComponent[] = [];
  if (header.length > 0) out.push({ type: "header", parameters: header });
  if (body.length > 0) out.push({ type: "body", parameters: body });
  for (const [index, { subType, parameters }] of [...buttons.entries()].sort((a, b) => a[0] - b[0]))
    out.push({ type: "button", sub_type: subType, index: String(index), parameters });
  return out;
}

export function buildComponents(
  contract: TemplateContract,
  values: Record<string, string>,
): MetaSendComponent[] {
  const missing = missingSlots(contract, values);
  if (missing.length > 0) {
    throw new Error(
      `buildComponents: ${missing.length} parameter(s) without a value — ${missing.map((s) => `${describeAddress(s.address)} {{${s.key}}}`).join(", ")}`,
    );
  }

  const named = contract.parameterFormat === "NAMED";
  const plans = contract.slots.filter((s) => s.address.kind !== "card");
  const out = componentsForLeafSlots(plans, values, named);

  const byCard = new Map<number, ParamSlot[]>();
  for (const slot of contract.slots) {
    if (slot.address.kind !== "card") continue;
    const list = byCard.get(slot.address.cardIndex) ?? [];
    list.push(slot);
    byCard.set(slot.address.cardIndex, list);
  }
  if (byCard.size > 0) {
    out.push({
      type: "carousel",
      cards: [...byCard.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([card_index, slots]) => ({
          card_index,
          components: componentsForLeafSlots(slots, values, named),
        })),
    });
  }

  return out;
}
