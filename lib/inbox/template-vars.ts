import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import type { MidiaDeTemplate } from "@/lib/templates/midias";
import { VARIAVEIS_DE_NOME_DO_CONTATO } from "@/lib/variaveis/catalogo";
import { resolverVariaveis, type InstanteDoEnvio } from "@/lib/variaveis/resolvedor";

/**
 * Interpola variáveis de template com dados do contato da conversa (Onda 5).
 * Suporta {{nome}} e {{primeiro_nome}}.
 */
export interface TemplateContact {
  name?: string | null;
  /**
   * Nome do perfil gravado pela ingestão (`contacts.display_name`), usado como
   * fallback quando `name` está vazio. Opcional:
   */
  displayName?: string | null;
}

/** Variáveis que o contato tem que preencher — as outras sempre ficam cruas. */
const VARIAVEIS_DE_NOME = VARIAVEIS_DE_NOME_DO_CONTATO;

/**
 * Nome completo a usar: a regra central de `nomeDoContato` — `name` (CRM) vence,
 * vazio cai no `displayName` (canal), e identificador técnico (`Contato 5431@lid`) …
 */
function nomeResolvido(contact: TemplateContact): string {
  return nomeDoContato({ name: contact.name, display_name: contact.displayName }) ?? "";
}

/**
 * `true` quando o corpo tem `{{nome}}`/`{{primeiro_nome}}` e o contato não tem
 * NENHUM dos dois nomes:
 */
export function faltouNomeDeContato(body: string, contact: TemplateContact): boolean {
  if (nomeResolvido(contact) !== "") return false;
  const { vazias } = resolverVariaveis(
    body,
    {
      nome: null,
      contact: { name: contact.name, display_name: contact.displayName },
    },
    { fonte: "inbox", quandoVazio: "literal" },
  );
  return VARIAVEIS_DE_NOME.some((key) => vazias.includes(key));
}

/**
 * Motivo FIXO que acompanha o botão quando a RESPOSTA é barrada pelo curinga
 * literal (#2744). Um literal, não dois:
 */
export const MOTIVO_CURINGA_LITERAL =
  "Contact without a name in the CRM: {{nome}}/{{primeiro_nome}} stayed literal in the text. Edit before sending.";

/** O motivo pelo qual a RESPOSTA ao cliente não pode sair — `null` quando pode. */
export function motivoDoCuringaLiteral(
  body: string,
  contact: TemplateContact,
): string | null {
  return faltouNomeDeContato(body, contact) ? MOTIVO_CURINGA_LITERAL : null;
}

/** O que uma resposta rápida guarda além do texto (#2526). */
export interface RespostaRapida {
  /**
   * O `id` do template (linhas de `message_templates`). O payload só lê `body`
   * e `midias`, mas recebe a linha COMPLETA vind do hook — escondê-lo no …
   */
  id?: string;
  body: string;
  /** `undefined`/`null` em linha antiga e em teste — os dois são "só texto". */
  midias?: readonly MidiaDeTemplate[] | null;
}

/**
 * O PAYLOAD DE USO (#2526): o que a escolha da resposta rápida entrega ao
 * compositor, pronto para virar uma mensagem editável.
 */
export function payloadDeUso(
  template: RespostaRapida,
  contact: TemplateContact,
  agora?: InstanteDoEnvio,
): { texto: string; midias: MidiaDeTemplate[] } {
  return {
    texto: interpolateTemplate(template.body, contact, agora),
    midias: [...(template.midias ?? [])],
  };
}

/** O corpo da resposta rápida com o nome do contato (#2744, #3687). */
export function interpolateTemplate(
  body: string,
  contact: TemplateContact,
  agora?: InstanteDoEnvio,
): string {
  return resolverVariaveis(
    body,
    {
      nome: nomeResolvido(contact) || null,
      contact: { name: contact.name, display_name: contact.displayName },
    },
    { fonte: "inbox", quandoVazio: "literal", agora },
  ).texto;
}
