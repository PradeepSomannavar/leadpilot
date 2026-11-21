/** OS VALORES DE UM MODELO, NO FORMATO QUE O PARCEIRO ACEITA. */
import { slotKey } from "@/lib/channels/meta/build-components";
import type { ParamSlot, TemplateContract } from "@/lib/channels/meta/template-contract";

export type MidiaDoCabecalho = { type: "image" | "video" | "document"; link: string };

export interface ParametrosDoParceiro {
  templateParams: string[];
  headerMedia?: MidiaDoCabecalho;
  templateButtonParams?: { index: number; subType: "url" | "copy_code"; value: string }[];
}

const MIDIA = new Set(["image", "video", "document"]);

function grupo(slot: ParamSlot): number {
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

function indiceDoBotao(slot: ParamSlot): number {
  return slot.address.kind === "button" ? slot.address.index : 0;
}

export function parametrosDoParceiro(
  contrato: TemplateContract | null,
  values: Record<string, string>,
): ParametrosDoParceiro {
  if (contrato === null) {
    return {
      templateParams: Object.keys(values)
        .filter((k) => /^\d+$/.test(k))
        .sort((a, b) => Number(a) - Number(b))
        .map((k) => values[k] ?? ""),
    };
  }

  // Ordem estável dentro do grupo: a do contrato, que é a ordem de aparição.
  const ordenados = contrato.slots
    .map((slot, posicao) => ({ slot, posicao }))
    .sort(
      (a, b) =>
        grupo(a.slot) - grupo(b.slot) ||
        indiceDoBotao(a.slot) - indiceDoBotao(b.slot) ||
        a.posicao - b.posicao,
    )
    .map((x) => x.slot);

  const templateParams: string[] = [];
  const templateButtonParams: NonNullable<ParametrosDoParceiro["templateButtonParams"]> = [];
  let headerMedia: MidiaDoCabecalho | undefined;

  for (const slot of ordenados) {
    // Carrossel tem campo próprio no parceiro (`templateCards`) e não entra aqui.
    if (slot.address.kind === "card") continue;
    const valor = (values[slotKey(slot.address, slot.key)] ?? "").trim();

    if (slot.address.kind === "header" && MIDIA.has(slot.expects)) {
      // Sem link, o parceiro usa a mídia de exemplo aprovada — não é erro.
      if (valor) headerMedia = { type: slot.expects as MidiaDoCabecalho["type"], link: valor };
      continue;
    }
    if (slot.address.kind === "button" && slot.expects === "coupon_code") {
      if (valor) templateButtonParams.push({ index: slot.address.index, subType: "copy_code", value: valor });
      continue;
    }
    // Texto do cabeçalho, do corpo e sufixo de link dinâmico: lista plana.
    templateParams.push(valor);
  }

  return {
    templateParams,
    ...(headerMedia ? { headerMedia } : {}),
    ...(templateButtonParams.length > 0 ? { templateButtonParams } : {}),
  };
}
