

import type { HeadquartersCountry, ProviderCountry } from "@/lib/ai/points/provedores";


export interface ServiceProvider {
  id: string;

  rotulo: string;

  pais: ProviderCountry;

  sede: HeadquartersCountry | null;

  paisDeclarado: HeadquartersCountry | null;

  quandoUsar: string;

  ondePegarAChave: string;

  prefixoDaChave: string;

  fonteDoPais: { url: string; consultadoEm: string } | null;
}

export const SERVICE_PROVIDERS = [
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
] as const satisfies readonly ServiceProvider[];




export const SERVICE_IDS = SERVICE_PROVIDERS.map((p) => p.id) as unknown as readonly [
  (typeof SERVICE_PROVIDERS)[number]["id"],
  ...(typeof SERVICE_PROVIDERS)[number]["id"][],
];

export const SERVICE_PROVIDER_BY_ID: ReadonlyMap<string, ServiceProvider> = new Map(
  SERVICE_PROVIDERS.map((p) => [p.id, p]),
);

export function isSupportedServiceProvider(id: string): boolean {
  return SERVICE_PROVIDER_BY_ID.has(id);
}
