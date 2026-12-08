import {
  ProspectingError,
  providerRequest,
  readResults as readResultsDaApify,
  readSearch as readSearchDaApify,
  startSearch as startSearchDaApify,
  type SearchOptions,
} from "./provider";
import { localHttpProvider, validateLocalHttpCredential } from "./provedor-local-http";
import { scavioProvider, validateScavioCredential } from "./provedor-scavio";
import { testProvider } from "./provedor-teste";
import type { SearchInput } from "./schema";

export interface ExecutionData {
  id: string;
  status: string;
  defaultDatasetId?: string;
  usageTotalUsd?: number;
}

export interface SearchProvider {
  startSearch(key: string, input: SearchInput, options?: SearchOptions): Promise<ExecutionData>;
  readSearch(keyLocal: string, id: string): Promise<ExecutionData>;
  readResults(keyLocal2: string, dataset: string, limit: number): Promise<Record<string, unknown>[]>;
}

/** Cada escolha traz o provedor E a régua de credencial daquela fonte. */
interface RecordOfProvider {
  provedor: SearchProvider;
  validarCredencial: (keyLocal3: string) => Promise<void>;
  /**
   * Esta escolha exige uma credencial SALVA por organização (`credential()`,
   * `store.ts`)? `apify` e `teste` sim — a chave é da organização.
   */
  exigeCredencialDaOrganizacao: boolean;
}

export const DEFAULT_PROVIDER = "apify";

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
    provedor: testProvider,
    validarCredencial: async (keyLocal5) => {
      if (!keyLocal5.trim())
        throw new ProspectingError("Enter the test provider's search key.");
    },
    exigeCredencialDaOrganizacao: true,
  },
  "local-http": {
    provedor: localHttpProvider,
    validarCredencial: validateLocalHttpCredential,
    exigeCredencialDaOrganizacao: false,
  },
  scavio: {
    provedor: scavioProvider,
    validarCredencial: validateScavioCredential,
    exigeCredencialDaOrganizacao: true,
  },
};

export interface SettingsSource {
  query(sql: string, params?: unknown[]): Promise<{ rows: { settings?: unknown }[] }>;
}

function choiceInSettings(settings: unknown): string | null {
  if (!settings || typeof settings !== "object") return null;
  const prospectingLocal = (settings as Record<string, unknown>).prospecting;
  if (!prospectingLocal || typeof prospectingLocal !== "object") return null;
  const provider = (prospectingLocal as Record<string, unknown>).provider;
  return typeof provider === "string" && provider.trim() ? provider.trim() : null;
}

async function choice(database: SettingsSource, organization: string): Promise<string> {
  const { rows } = await database.query("select settings from organizations where id=$1", [
    organization,
  ]);
  return choiceInSettings(rows[0]?.settings) ?? DEFAULT_PROVIDER;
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

export async function organizationProvider(
  databaseLocal: SettingsSource,
  organizationLocal: string,
): Promise<SearchProvider> {
  return recordOfChoice(await choice(databaseLocal, organizationLocal)).provedor;
}

/**
 * A escolha desta organização exige uma credencial salva (`credential()`,
 * `store.ts`)? `false` só para o `local-http` (#2942), cuja URL vem da …
 */
export async function providerRequiresOrganizationCredential(
  databaseLocal2: SettingsSource,
  organizationLocal2: string,
): Promise<boolean> {
  return recordOfChoice(await choice(databaseLocal2, organizationLocal2)).exigeCredencialDaOrganizacao;
}

/** A régua de credencial do provedor escolhido — sem escolha, a Apify de sempre (`users/me`). */
export async function validateOrganizationCredential(
  databaseLocal3: SettingsSource,
  organizationLocal3: string,
  keyLocal6: string,
): Promise<void> {
  await recordOfChoice(await choice(databaseLocal3, organizationLocal3)).validarCredencial(keyLocal6);
}
