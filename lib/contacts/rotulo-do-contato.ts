/** COMO SE CHAMA ESTA PESSOA NA TELA — uma decisão, um lugar. */

import { phoneForDisplay } from "@/lib/channels/phone-variants";

/** O que qualquer tela precisa saber para chamar alguém pelo nome. */
export interface ContatoNomeavel {
  display_name?: string | null;
  name?: string | null;
  phone_number?: string | null;
}

/** Quando não há nada apresentável. Um literal, não quatro. */
export const SEM_NOME = "No name";

/** Cheira a identificador de máquina? */
export function ehIdentificadorTecnico(valor: string): boolean {
  const v = valor.trim();
  if (v === "") return true;
  // Sufixos de endereçamento do WhatsApp em qualquer posição.
  if (/@(lid|c\.us|s\.whatsapp\.net|g\.us)\b/i.test(v)) return true;
  // O rótulo que o código antigo inventava: "Contato " + dígitos, e só isso.
  if (/^contato\s+\d+$/i.test(v)) return true;
  // Só dígitos e longo demais para ser apelido — é id, não nome. Telefone
  // formatado (com +, espaço ou hífen) NÃO cai aqui:
  if (/^\d{9,}$/.test(v)) return true;
  return false;
}

/**
 * O nome de gente: primeiro o que uma pessoa escolheu (`name` — "Editar
 * contato", proposta de dado aprovada), depois o que o canal informou …
 */
export function nomeDoContato(c: ContatoNomeavel | null | undefined): string | null {
  if (!c) return null;
  for (const bruto of [c.name, c.display_name]) {
    const v = (bruto ?? "").trim();
    if (v !== "" && !ehIdentificadorTecnico(v)) return v;
  }
  return null;
}

/**
 * O rótulo. O nome de gente (`nomeDoContato`), depois o número — e só então a
 * admissão de que não se sabe o nome.
 */
export function rotuloDoContato(
  c: ContatoNomeavel | null | undefined,
  t: (texto: string) => string = (texto) => texto,
): string {
  if (!c) return t(SEM_NOME);

  const nome = nomeDoContato(c);
  if (nome) return nome;

  const tel = (c.phone_number ?? "").trim();
  if (tel !== "") return phoneForDisplay(tel);

  return t(SEM_NOME);
}

/**
 * O rótulo que SÓ A EQUIPE vê: o de `rotuloDoContato`, com o nome salvo na
 * agenda do celular (`address_book_name`) entre o nome escolhido no CRM e o …
 */
export function rotuloParaAEquipe(
  c: (ContatoNomeavel & { address_book_name?: string | null }) | null | undefined,
  t: (texto: string) => string = (texto) => texto,
): string {
  const escolhido = (c?.name ?? "").trim();
  if (escolhido !== "" && !ehIdentificadorTecnico(escolhido)) return escolhido;
  const agenda = (c?.address_book_name ?? "").trim();
  if (agenda !== "" && !ehIdentificadorTecnico(agenda)) return agenda;
  return rotuloDoContato(c, t);
}
