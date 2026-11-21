/**
 * O DESPACHANTE DA BUSCA — a #1758 torna o provedor ESCOLHA da organização,
 * e não constante de módulo.
 */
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

/** O que a campanha guarda de uma execução: id, estado e — se houver — dataset e custo. */
export interface DadosDaExecucao {
  id: string;
  status: string;
  defaultDatasetId?: string;
  usageTotalUsd?: number;
}

/**
 * A interface única do despacho (#1758, F2). Três operações, iguais para todo
 * provedor — é por elas que `worker.ts` e `guard.ts` não mudam:
 */
export interface ProvedorDeBusca {
  /** `opcoes.idioma`: o da organização (`idioma.ts`). Provedor que não o usa, ignora. */
  startSearch(chave: string, input: SearchInput, opcoes?: OpcoesDaBusca): Promise<DadosDaExecucao>;
  readSearch(chave: string, id: string): Promise<DadosDaExecucao>;
  readResults(chave: string, dataset: string, limit: number): Promise<Record<string, unknown>[]>;
}

/** Cada escolha traz o provedor E a régua de credencial daquela fonte. */
interface RegistroDoProvedor {
  provedor: ProvedorDeBusca;
  validarCredencial: (chave: string) => Promise<void>;
  /**
   * Esta escolha exige uma credencial SALVA por organização (`credential()`,
   * `store.ts`)? `apify` e `teste` sim — a chave é da organização.
   */
  exigeCredencialDaOrganizacao: boolean;
}

/** O default da issue: organização sem escolha nenhuma continua na Apify. */
export const PROVEDOR_PADRAO = "apify";

const REGISTRO: Record<string, RegistroDoProvedor> = {
  apify: {
    provedor: {
      startSearch: startSearchDaApify,
      readSearch: readSearchDaApify,
      readResults: readResultsDaApify,
    },
    validarCredencial: async (chave) => {
      await providerRequest(chave, "users/me");
    },
    exigeCredencialDaOrganizacao: true,
  },
  teste: {
    provedor: provedorDeTeste,
    validarCredencial: async (chave) => {
      // Sem rede: o provedor de teste não tem o que confirmar além da chave existir.
      if (!chave.trim())
        throw new ProspectingError("Enter the test provider's search key.");
    },
    exigeCredencialDaOrganizacao: true,
  },
  /**
   * #2942: o engine de scraping self-hosted, apontado pela INSTALAÇÃO
   * (`PROSPECTING_LOCAL_HTTP_URL`) e não pela organização.
   */
  "local-http": {
    provedor: provedorLocalHttp,
    validarCredencial: validarCredencialLocalHttp,
    exigeCredencialDaOrganizacao: false,
  },
  /**
   * #1758, classe 1: a API da Scavio (Google Maps), com a chave DA ORGANIZAÇÃO
   * na mesma coluna cifrada da Apify.
   */
  scavio: {
    provedor: provedorScavio,
    validarCredencial: validarCredencialScavio,
    exigeCredencialDaOrganizacao: true,
  },
};

/** Fonte mínima do que este módulo precisa ler: uma linha de `organizations.settings`. */
export interface FonteDeSettings {
  query(sql: string, params?: unknown[]): Promise<{ rows: { settings?: unknown }[] }>;
}

/**
 * A escolha LIDA, em defensivo: `settings` é jsonb livre escrito por várias
 * telas, então nada aqui assume forma.
 */
function escolhaNasSettings(settings: unknown): string | null {
  if (!settings || typeof settings !== "object") return null;
  const prospeccao = (settings as Record<string, unknown>).prospecting;
  if (!prospeccao || typeof prospeccao !== "object") return null;
  const provider = (prospeccao as Record<string, unknown>).provider;
  return typeof provider === "string" && provider.trim() ? provider.trim() : null;
}

async function escolha(banco: FonteDeSettings, organizacao: string): Promise<string> {
  const { rows } = await banco.query("select settings from organizations where id=$1", [
    organizacao,
  ]);
  return escolhaNasSettings(rows[0]?.settings) ?? PROVEDOR_PADRAO;
}

/**
 * O `teste` só existe sob `NODE_ENV=test` (#2174). Ele grava empresas falsas com
 * telefones em formato válido de celular, e o worker aborda os candidatos por …
 */
function disponivelNesteAmbiente(nome: string): boolean {
  return nome !== "teste" || process.env.NODE_ENV === "test";
}

function registroDaEscolha(nome: string): RegistroDoProvedor {
  const registro = disponivelNesteAmbiente(nome) ? REGISTRO[nome] : undefined;
  if (!registro)
    throw new ProspectingError(
      `Unknown search provider in this organization: ${nome}. Fix the choice in settings.prospecting.provider.`,
    );
  return registro;
}

/** O provedor que ESTA organização vai chamar. Nenhuma outra é afetada pela escolha. */
export async function provedorDaOrganizacao(
  banco: FonteDeSettings,
  organizacao: string,
): Promise<ProvedorDeBusca> {
  return registroDaEscolha(await escolha(banco, organizacao)).provedor;
}

/**
 * A escolha desta organização exige uma credencial salva (`credential()`,
 * `store.ts`)? `false` só para o `local-http` (#2942), cuja URL vem da …
 */
export async function provedorExigeCredencialDaOrganizacao(
  banco: FonteDeSettings,
  organizacao: string,
): Promise<boolean> {
  return registroDaEscolha(await escolha(banco, organizacao)).exigeCredencialDaOrganizacao;
}

/** A régua de credencial do provedor escolhido — sem escolha, a Apify de sempre (`users/me`). */
export async function validarCredencialDaOrganizacao(
  banco: FonteDeSettings,
  organizacao: string,
  chave: string,
): Promise<void> {
  await registroDaEscolha(await escolha(banco, organizacao)).validarCredencial(chave);
}
