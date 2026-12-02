

import type { PaisDaSede, PaisDoProvedor } from "@/lib/ai/pontos/provedores";


export interface ProvedorDeServico {
  id: string;

  rotulo: string;

  pais: PaisDoProvedor;

  sede: PaisDaSede | null;

  paisDeclarado: PaisDaSede | null;

  quandoUsar: string;

  ondePegarAChave: string;

  prefixoDaChave: string;

  fonteDoPais: { url: string; consultadoEm: string } | null;
}

export const PROVEDORES_DE_SERVICO = [
  {
    id: "elevenlabs",
    rotulo: "ElevenLabs (voz)",


    pais: "desconhecido",


    sede: null,
    paisDeclarado: null,
    quandoUsar:
      "So the agent can hear the audio the customer sends more accurately (including telling speakers apart) and reply by speaking, in a voice note, when it makes sense.",
    ondePegarAChave: "https://elevenlabs.io/app/settings/api-keys",
    prefixoDaChave: "sk_…",
    fonteDoPais: null,
  },
] as const satisfies readonly ProvedorDeServico[];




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
