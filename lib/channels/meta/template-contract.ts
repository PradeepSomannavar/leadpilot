
export type ButtonSubType = "url" | "copy_code" | "quick_reply";

export type SlotExpects =
  | "text"
  | "currency"
  | "date_time"
  | "image"
  | "video"
  | "document"
  | "url_suffix"
  | "coupon_code";

export type SlotAddress =
  | { kind: "header" }
  | { kind: "body" }
  | { kind: "button"; subType: ButtonSubType; index: number }
  | { kind: "card"; cardIndex: number; inner: LeafAddress };

export type LeafAddress = Exclude<SlotAddress, { kind: "card" }>;

export interface ParamSlot {
  address: SlotAddress;
  key: string;
  expects: SlotExpects;
  contextBefore: string;
  contextAfter: string;
}

export type ParameterFormat = "POSITIONAL" | "NAMED";

export interface TemplateContract {
  name: string;
  language: string;
  parameterFormat: ParameterFormat;
  slots: ParamSlot[];
}

interface MetaButton {
  type?: string;
  text?: string;
  url?: string;
}
interface MetaComponent {
  type?: string;
  format?: string;
  text?: string;
  buttons?: MetaButton[];
  cards?: { components?: MetaComponent[] }[];
}

const PLACEHOLDER = /\{\{(\w+)\}\}/g;
const CONTEXT_CHARS = 40;

function slotsFromText(text: string, address: LeafAddress, expects: SlotExpects): ParamSlot[] {
  const out: ParamSlot[] = [];
  for (const m of text.matchAll(PLACEHOLDER)) {
    const at = m.index ?? 0;
    out.push({
      address,
      key: m[1]!,
      expects,
      contextBefore: text.slice(Math.max(0, at - CONTEXT_CHARS), at).replace(/\s+/g, " ").trimStart(),
      contextAfter: text
        .slice(at + m[0].length, at + m[0].length + CONTEXT_CHARS)
        .replace(/\s+/g, " ")
        .trimEnd(),
    });
  }
  return out;
}

const MEDIA_FORMAT: Record<string, SlotExpects> = {
  IMAGE: "image",
  VIDEO: "video",
  DOCUMENT: "document",
};

function buttonSubType(b: MetaButton): ButtonSubType | null {
  const t = (b.type ?? "").toUpperCase();
  if (t === "URL") return "url";
  if (t === "COPY_CODE") return "copy_code";
  return null;
}

function slotsFromLeafComponents(
  components: MetaComponent[],
  wrap: (leaf: LeafAddress) => SlotAddress,
): ParamSlot[] {
  const out: ParamSlot[] = [];

  for (const c of components) {
    const type = (c.type ?? "").toUpperCase();

    if (type === "HEADER") {
      const media = MEDIA_FORMAT[(c.format ?? "").toUpperCase()];
      if (media) {
        out.push({
          address: wrap({ kind: "header" }),
          key: "1",
          expects: media,
          contextBefore: "",
          contextAfter: "",
        });
      } else if (c.text) {
        out.push(...slotsFromText(c.text, { kind: "header" }, "text").map((s) => ({ ...s, address: wrap(s.address as LeafAddress) })));
      }
      continue;
    }

    if (type === "BODY" && c.text) {
      out.push(...slotsFromText(c.text, { kind: "body" }, "text").map((s) => ({ ...s, address: wrap(s.address as LeafAddress) })));
      continue;
    }

    if (type === "BUTTONS") {
      (c.buttons ?? []).forEach((b, index) => {
        const subType = buttonSubType(b);
        if (!subType) return;
        if (subType === "copy_code") {
          out.push({
            address: wrap({ kind: "button", subType, index }),
            key: "1",
            expects: "coupon_code",
            contextBefore: b.text ?? "",
            contextAfter: "",
          });
          return;
        }
        for (const s of slotsFromText(b.url ?? "", { kind: "button", subType, index }, "url_suffix")) {
          out.push({ ...s, address: wrap(s.address as LeafAddress) });
        }
      });
    }
  }

  return out;
}

export function deriveTemplateContract(t: {
  name: string;
  language: string;
  parameter_format?: string;
  components?: MetaComponent[];
}): TemplateContract {
  const components = t.components ?? [];
  const slots: ParamSlot[] = slotsFromLeafComponents(components, (leaf) => leaf);

  for (const c of components) {
    if ((c.type ?? "").toUpperCase() !== "CAROUSEL") continue;
    (c.cards ?? []).forEach((card, cardIndex) => {
      slots.push(
        ...slotsFromLeafComponents(card.components ?? [], (leaf) => ({
          kind: "card",
          cardIndex,
          inner: leaf,
        })),
      );
    });
  }

  return {
    name: t.name,
    language: t.language,
    parameterFormat: t.parameter_format === "NAMED" ? "NAMED" : "POSITIONAL",
    slots,
  };
}

export function describeAddress(a: SlotAddress): string {
  switch (a.kind) {
    case "header":
      return "cabeçalho";
    case "body":
      return "corpo";
    case "button":
      return `botão ${a.index + 1} (${a.subType})`;
    case "card":
      return `card ${a.cardIndex + 1} › ${describeAddress(a.inner)}`;
  }
}
