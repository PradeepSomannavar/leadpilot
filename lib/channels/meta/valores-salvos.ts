/**
 * O que pode ficar salvo num modelo, para o operador não colar o mesmo link a
 * cada disparo — e o que NÃO pode.
 */
import { slotKey } from "./build-components";
import type { TemplateContract } from "./template-contract";

const MIDIA = new Set(["image", "video", "document"]);

export type MesclaDeValores =
  | { ok: true; valores: Record<string, string> }
  | { ok: false; motivo: "chave_nao_e_midia"; chave: string }
  | { ok: false; motivo: "link_invalido"; chave: string };

/** Link que a plataforma consegue baixar: `https://` com host. */
function ehLinkPublico(valor: string): boolean {
  try {
    const u = new URL(valor);
    return u.protocol === "https:" && u.hostname.length > 0;
  } catch {
    return false;
  }
}

/** Aplica `novos` sobre `atuais` e devolve o que fica salvo. */
export function mesclarValoresSalvos(
  contrato: TemplateContract,
  atuais: Record<string, unknown>,
  novos: Record<string, string>,
): MesclaDeValores {
  const chavesDeMidia = new Set(
    contrato.slots.filter((s) => MIDIA.has(s.expects)).map((s) => slotKey(s.address, s.key)),
  );

  // Só o que ainda é slot de mídia sobrevive: link salvo para um cabeçalho que
  // deixou de ser mídia não pode continuar pré-preenchendo nada.
  const valores: Record<string, string> = {};
  for (const [chave, valor] of Object.entries(atuais)) {
    if (chavesDeMidia.has(chave) && typeof valor === "string") valores[chave] = valor;
  }

  for (const [chave, bruto] of Object.entries(novos)) {
    if (!chavesDeMidia.has(chave)) return { ok: false, motivo: "chave_nao_e_midia", chave };
    const valor = bruto.trim();
    if (valor === "") {
      delete valores[chave];
      continue;
    }
    if (!ehLinkPublico(valor)) return { ok: false, motivo: "link_invalido", chave };
    valores[chave] = valor;
  }

  return { ok: true, valores };
}
