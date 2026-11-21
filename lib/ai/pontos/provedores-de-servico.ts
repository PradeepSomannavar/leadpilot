/**
 * OS PROVEDORES DE SERVIÇO QUE O SISTEMA SABE USAR — irmã de
 * `lib/ai/pontos/provedores.ts`, para quem NÃO conversa com o cliente.
 */

import type { PaisDaSede, PaisDoProvedor } from "@/lib/ai/pontos/provedores";

/** Como a chave daquele serviço é validada e o que a tela precisa pedir. */
export interface ProvedorDeServico {
  id: string;
  /** Nome como o operador conhece. */
  rotulo: string;
  /**
   * O código que as superfícies imprimem: a declaração quando existe, senão a
   * sede registrada (#4588). Ver `ProvedorSuportado.pais` no catálogo irmão.
   */
  pais: PaisDoProvedor;
  /**
   * A SEDE registrada pelo catálogo — onde fica a empresa que recebe o áudio,
   * e não onde ele é processado (#4588). `null` em `desconhecido`/`operador`.
   */
  sede: PaisDaSede | null;
  /**
   * A declaração do provedor sobre a região de processamento, `null` quando
   * ele não publica essa informação (#4588).
   */
  paisDeclarado: PaisDaSede | null;
  /** Uma frase sobre quando escolher este, para quem não acompanha o mercado. */
  quandoUsar: string;
  /** Onde o operador pega a chave — a tela mostra o link. */
  ondePegarAChave: string;
  /** Como a chave começa — vira placeholder do campo, para a pessoa reconhecer que copiou a coisa certa. */
  prefixoDaChave: string;
  /**
   * De onde veio a declaração de processamento (#4519), no mesmo vocabulário
   * do catálogo irmão:
   */
  fonteDoPais: { url: string; consultadoEm: string } | null;
}

export const PROVEDORES_DE_SERVICO = [
  {
    id: "elevenlabs",
    rotulo: "ElevenLabs (voz)",
    // NÃO DECLARADO, como a Requesty: a sede da empresa que responde a API não
    // está numa fonte que este repo possa citar com data.
    pais: "desconhecido",
    // Sem sede citável e sem declaração de região: o áudio sai, e o contrato
    // diz o que se sabe — que não se sabe (#4588).
    sede: null,
    paisDeclarado: null,
    quandoUsar:
      "So the agent can hear the audio the customer sends more accurately (including telling speakers apart) and reply by speaking, in a voice note, when it makes sense.",
    ondePegarAChave: "https://elevenlabs.io/app/settings/api-keys",
    prefixoDaChave: "sk_…",
    fonteDoPais: null,
  },
] as const satisfies readonly ProvedorDeServico[];
// `as const satisfies`, mesma razão do arquivo irmão: anotar o tipo apagaria os
// literais e `ServiceProvider` (em provider-validators.ts) viraria `string`.

/** Só os ids, na forma que o `z.enum` exige (tupla não-vazia de literais). */
export const IDS_DE_SERVICO = PROVEDORES_DE_SERVICO.map((p) => p.id) as unknown as readonly [
  (typeof PROVEDORES_DE_SERVICO)[number]["id"],
  ...(typeof PROVEDORES_DE_SERVICO)[number]["id"][],
];

export const PROVEDOR_DE_SERVICO_POR_ID: ReadonlyMap<string, ProvedorDeServico> = new Map(
  PROVEDORES_DE_SERVICO.map((p) => [p.id, p]),
);

export function ehProvedorDeServicoSuportado(id: string): boolean {
  return PROVEDOR_DE_SERVICO_POR_ID.has(id);
}
