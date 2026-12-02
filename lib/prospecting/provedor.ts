import {
  ProspectingError,
  providerRequest,
  readResults as readResultsDaApify,
  readSearch as readSearchDaApify,
  startSearch as startSearchDaApify,
  type OpcoesDaBusca,
} from "./provider";
import { provedorLocalHttp, validarCredencialLocalHttp } from "./provedor-local-http";
import { provedorScavio, validarCredencialScavio } from "./provedor-scavio";
import { provedorDeTeste } from "./provedor-teste";
import type { SearchInput } from "./schema";

export interface DadosDaExecucao {
  id: string;
  status: string;
  defaultDatasetId?: string;
  usageTotalUsd?: number;
}

export interface ProvedorDeBusca {
  startSearch(key: string, input: SearchInput, options?: OpcoesDaBusca): Promise<DadosDaExecucao>;
  readSearch(keyLocal: string, id: string): Promise<DadosDaExecucao>;
  readResults(keyLocal2: string, dataset: string, limit: number): Promise<Record<string, unknown>[]>;
}

/** Cada escolha traz o provedor E a régua de credencial daquela fonte. */
interface RecordOfProvider {
  provedor: ProvedorDeBusca;
  validarCredencial: (keyLocal3: string) => Promise<void>;
  /**
   * Esta escolha exige uma credencial SALVA por organização (`credential()`,
   * `store.ts`)? `apify` e `teste` sim — a chave é da organização.
   */
  exigeCredencialDaOrganizacao: boolean;
}

export const PROVEDOR_PADRAO = "apify";

const RECORD: Record<string, RecordOfProvider> = {
  apify: {
    provedor: {
      startSearch: startSearchDaApify,
      readSearch: readSearchDaApify,
      readResults: readResultsDaApify,
    },
    validarCredencial: async (keyLocal4) => {
      await providerRequest(keyLocal4, "users/me");
    },
    exigeCredencialDaOrganizacao: true,
  },
  teste: {
    provedor: provedorDeTeste,
    validarCredencial: async (keyLocal5) => {
      if (!keyLocal5.trim())
        throw new ProspectingError("Enter the test provider's search key.");
    },
    exigeCredencialDaOrganizacao: true,
  },
  "local-http": {
    provedor: provedorLocalHttp,
    validarCredencial: validarCredencialLocalHttp,
    exigeCredencialDaOrganizacao: false,
  },
  scavio: {
    provedor: provedorScavio,
    validarCredencial: validarCredencialScavio,
    exigeCredencialDaOrganizacao: true,
  },
};

export interface FonteDeSettings {
  query(sql: string, params?: unknown[]): Promise<{ rows: { settings?: unknown }[] }>;
}

function choiceInSettings(settings: unknown): string | null {
  if (!settings || typeof settings !== "object") return null;
  const prospectingLocal = (settings as Record<string, unknown>).prospecting;
  if (!prospectingLocal || typeof prospectingLocal !== "object") return null;
  const provider = (prospectingLocal as Record<string, unknown>).provider;
  return typeof provider === "string" && provider.trim() ? provider.trim() : null;
}

async function choice(database: FonteDeSettings, organization: string): Promise<string> {
  const { rows } = await database.query("select settings from organizations where id=$1", [
    organization,
  ]);
  return choiceInSettings(rows[0]?.settings) ?? PROVEDOR_PADRAO;
}

function availableInThisEnvironment(name: string): boolean {
  return name !== "teste" || process.env.NODE_ENV === "test";
}

function recordOfChoice(nameLocal: string): RecordOfProvider {
  const record = availableInThisEnvironment(nameLocal) ? RECORD[nameLocal] : undefined;
  if (!record)
    throw new ProspectingError(
      `Unknown search provider in this organization: ${nameLocal}. Fix the choice in settings.prospecting.provider.`,
    );
  return record;
}

export async function provedorDaOrganizacao(
  databaseLocal: FonteDeSettings,
  organizationLocal: string,
): Promise<ProvedorDeBusca> {
  return recordOfChoice(await choice(databaseLocal, organizationLocal)).provedor;
}

/**
 * A escolha desta organização exige uma credencial salva (`credential()`,
 * `store.ts`)? `false` só para o `local-http` (#2942), cuja URL vem da …
 */
export async function provedorExigeCredencialDaOrganizacao(
  databaseLocal2: FonteDeSettings,
  organizationLocal2: string,
): Promise<boolean> {
  return recordOfChoice(await choice(databaseLocal2, organizationLocal2)).exigeCredencialDaOrganizacao;
}

/** A régua de credencial do provedor escolhido — sem escolha, a Apify de sempre (`users/me`). */
export async function validarCredencialDaOrganizacao(
  databaseLocal3: FonteDeSettings,
  organizationLocal3: string,
  keyLocal6: string,
): Promise<void> {
  await recordOfChoice(await choice(databaseLocal3, organizationLocal3)).validarCredencial(keyLocal6);
}
