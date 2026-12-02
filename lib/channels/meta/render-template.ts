import { slotKey } from "./build-components";
import {
  deriveTemplateContract,
  type LeafAddress,
  type ParamSlot,
  type SlotAddress,
  type TemplateContract,
} from "./template-contract";

interface ComponentText {
  type?: string;
  text?: string;
  url?: string;
  phone_number?: string;
  buttons?: ComponentText[];
  cards?: { components?: unknown[] }[];
}

export interface BlocoDaPrevia {
  cabecalho: string | null;
  midia: { formato: string; link: string | null } | null;
  corpo: string;
  botoes: { tipo: string; texto: string; url: string | null; telefone: string | null }[];
}

export interface PreviaDaMensagem extends BlocoDaPrevia {
  rodape: string | null;
  cards: (BlocoDaPrevia & { indice: number })[];
}

type TargetOfPiece = { kind: "header" } | { kind: "body" } | { kind: "button"; index: number };

function mapOfValues(
  contract: TemplateContract,
  values: Record<string, string>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const s of contract.slots) {
    const keyLocal = slotKey(s.address, s.key);
    const value = values[keyLocal];
    if (value !== undefined && value.trim() !== "") map.set(keyLocal, value);
  }
  return map;
}

function sheetOf(s: ParamSlot, cardIndex: number | null): LeafAddress | null {
  if (s.address.kind === "card") {
    return cardIndex !== null && s.address.cardIndex === cardIndex ? s.address.inner : null;
  }
  return cardIndex === null ? s.address : null;
}

function addressOf(
  slots: ParamSlot[],
  target: TargetOfPiece,
  cardIndex: number | null,
): SlotAddress | null {
  const found = slots.find((s) => {
    const sheet = sheetOf(s, cardIndex);
    if (!sheet || sheet.kind !== target.kind) return false;
    if (target.kind === "button") return sheet.kind === "button" && sheet.index === target.index;
    return true;
  });
  return found ? found.address : null;
}

function fill(textLocal: string, addressLocal: SlotAddress | null, mapLocal: Map<string, string>): string {
  if (!addressLocal) return textLocal;
  return textLocal.replace(
    /\{\{(\w+)\}\}/g,
    (whole, keyLocal2: string) => mapLocal.get(slotKey(addressLocal, keyLocal2)) ?? whole,
  );
}

function readBlock(
  list: ComponentText[],
  slots: ParamSlot[],
  mapLocal2: Map<string, string>,
  cardIndex: number | null,
): BlocoDaPrevia {
  const block: BlocoDaPrevia = { cabecalho: null, midia: null, corpo: "", botoes: [] };

  for (const c of list) {
    const typeLocal = String(c.type ?? "").toUpperCase();

    if (typeLocal === "HEADER") {
      if (typeof c.text === "string" && c.text.length > 0) {
        block.cabecalho = fill(c.text, addressOf(slots, { kind: "header" }, cardIndex), mapLocal2);
      }
      const slotOfMedia = slots.find((s) => {
        const sheetLocal = sheetOf(s, cardIndex);
        return sheetLocal?.kind === "header" && s.expects !== "text";
      });
      if (slotOfMedia) {
        block.midia = {
          formato: slotOfMedia.expects,
          link: mapLocal2.get(slotKey(slotOfMedia.address, slotOfMedia.key)) ?? null,
        };
      }
    } else if (typeLocal === "BODY") {
      if (typeof c.text === "string" && c.text.length > 0) {
        block.corpo = fill(c.text, addressOf(slots, { kind: "body" }, cardIndex), mapLocal2);
      }
    } else if (typeLocal === "BUTTONS") {
      (c.buttons ?? []).forEach((b, index) => {
        const end = addressOf(slots, { kind: "button", index }, cardIndex);
        block.botoes.push({
          tipo: String(b.type ?? "").toUpperCase(),
          texto: typeof b.text === "string" ? fill(b.text, end, mapLocal2) : "",
          url: typeof b.url === "string" && b.url.length > 0 ? fill(b.url, end, mapLocal2) : null,
          telefone:
            typeof b.phone_number === "string" && b.phone_number.length > 0
              ? b.phone_number
              : null,
        });
      });
    }
  }

  return block;
}

export function renderTemplatePreview(
  components: unknown,
  values: Record<string, string>,
  meta: { name: string; language: string; parameterFormat?: string },
): PreviaDaMensagem {
  const contractLocal = deriveTemplateContract({
    name: meta.name,
    language: meta.language,
    ...(meta.parameterFormat !== undefined ? { parameter_format: meta.parameterFormat } : {}),
    components: components as never,
  });

  const mapLocal3 = mapOfValues(contractLocal, values);
  const listLocal = Array.isArray(components) ? (components as ComponentText[]) : [];

  const blockLocal = readBlock(listLocal, contractLocal.slots, mapLocal3, null);
  let footer: string | null = null;
  const cards: (BlocoDaPrevia & { indice: number })[] = [];

  for (const c of listLocal) {
    const typeLocal2 = String(c.type ?? "").toUpperCase();
    if (typeLocal2 === "FOOTER") {
      footer = typeof c.text === "string" && c.text.length > 0 ? c.text : null;
    } else if (typeLocal2 === "CAROUSEL") {
      (c.cards ?? []).forEach((card, indexLocal) => {
        const children = Array.isArray(card?.components)
          ? (card.components as ComponentText[])
          : [];
        cards.push({ indice: indexLocal, ...readBlock(children, contractLocal.slots, mapLocal3, indexLocal) });
      });
    }
  }

  return { ...blockLocal, rodape: footer, cards };
}

export function renderTemplateBody(
  components: unknown,
  values: Record<string, string>,
  meta: { name: string; language: string; parameterFormat?: string },
): string {
  const preview = renderTemplatePreview(components, values, meta);
  return [preview.cabecalho, preview.corpo]
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .join("\n\n");
}
