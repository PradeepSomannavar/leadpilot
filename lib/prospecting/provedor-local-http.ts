/** #2942 — O PROVEDOR `local-http`: engine de scraping self-hosted, sem Apify. */
import { motivoDaRecusaDeDestino } from "@/lib/automation/destinos-internos-autorizados";

import { ProspectingError } from "./provider";
import type { DadosDaExecucao, ProvedorDeBusca } from "./provedor";
import type { SearchInput } from "./schema";

/** Teto de uma chamada ao engine. O scrape em si é assíncrono no engine — aqui só se fala o protocolo. */
const TIMEOUT_MS = 20_000;

/** A URL da INSTALAÇÃO vira a base das chamadas, ou o erro FECHADO de sempre. */
export function baseDoEngine(url: string): string {
  const bruta = url.trim().replace(/\/+$/, "");
  if (!bruta) throw new ProspectingError("Enter the local search engine's URL.");
  let alvo: URL;
  try {
    alvo = new URL(bruta);
  } catch {
    throw new ProspectingError(
      `The local search engine's URL isn't valid: ${bruta}. Use the full address, with http:// or https://.`,
    );
  }
  if (alvo.protocol !== "http:" && alvo.protocol !== "https:")
    throw new ProspectingError(
      `The local search engine's URL must start with http:// or https:// (received: ${bruta}).`,
    );
  return bruta;
}

/** A base do engine, já AUTORIZADA como destino. */
export async function baseDoEngineDaInstalacao(): Promise<string> {
  const base = baseDoEngine(process.env.PROSPECTING_LOCAL_HTTP_URL ?? "");
  const recusa = await motivoDaRecusaDeDestino(base, "instalacao");
  if (recusa)
    throw new ProspectingError(
      `The local search engine's address isn't an authorized destination (${recusa}). Adjust PROSPECTING_LOCAL_HTTP_URL or allow the destination in /admin/destinos-internos.`,
      422,
    );
  return base;
}

/** O estado do engine na língua que `store.ts` já lê. Estado novo = erro fechado, não palpite. */
function statusDoEngine(status: string): string {
  switch (status.trim().toLowerCase()) {
    case "completed":
      return "SUCCEEDED";
    case "pending":
    case "running":
    case "scheduled":
    case "retryable":
    case "available":
      return "RUNNING";
    case "failed":
    case "cancelled":
    case "discarded":
      return "FAILED";
    default:
      throw new ProspectingError(
        `The local search engine returned an unknown state: ${status}.`,
        502,
      );
  }
}

/** O estado da execução, ou erro fechado quando o engine não o diz. */
function estado(corpo: CorpoDoJob): string {
  if (typeof corpo.status !== "string" || !corpo.status.trim())
    throw new ProspectingError("The local search engine responded without the run's state.", 502);
  return statusDoEngine(corpo.status);
}

/** Falha de rede/servidor do engine é 502 — mesma classificação da falha da Apify em `provider.ts`. */
async function pedir(
  url: string,
  caminho: string,
  init?: { method?: string; body?: string },
): Promise<Response> {
  let resposta: Response;
  try {
    resposta = await fetch(`${url}${caminho}`, {
      method: init?.method ?? "GET",
      redirect: "error",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: init?.body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ProspectingError(
      `The local search engine didn't respond within ${url}. Check that it's up and that PROSPECTING_LOCAL_HTTP_URL points to it.`,
      502,
    );
  }
  if (!resposta.ok)
    throw new ProspectingError(
      resposta.status === 404
        ? "The local search engine doesn't know this search."
        : `Local search engine unavailable (HTTP ${resposta.status}).`,
      502,
    );
  return resposta;
}

/** O corpo de `GET /api/v1/jobs/{id}` — só o que este provedor lê. */
interface CorpoDoJob {
  job_id?: unknown;
  status?: unknown;
  results?: unknown;
}

async function corpoDoJob(url: string, id: string): Promise<CorpoDoJob> {
  const resposta = await pedir(url, `/api/v1/jobs/${encodeURIComponent(id)}`);
  const corpo = (await resposta.json()) as CorpoDoJob;
  if (typeof corpo?.job_id !== "string" || !corpo.job_id)
    throw new ProspectingError(
      "The local search engine responded without the run's identifier.",
      502,
    );
  return corpo;
}

/**
 * O `_url` dos três métodos é o valor que a ORGANIZAÇÃO informaria — e é
 * IGNORADO: a base sai de `baseDoEngineDaInstalacao()`.
 */
export const provedorLocalHttp: ProvedorDeBusca = {
  async startSearch(_url, input: SearchInput): Promise<DadosDaExecucao> {
    const base = await baseDoEngineDaInstalacao();
    const resposta = await pedir(base, "/api/v1/scrape", {
      method: "POST",
      body: JSON.stringify({
        // A consulta inteira vai no keyword: o engine não geocodifica o texto de
        // `location` por nós, e o formato é o dos exemplos dele ("cafes in athens").
        keyword: `${input.niche} em ${input.location}`,
        lang: "pt-BR",
        max_depth: 1,
        timeout: 300,
      }),
    });
    const corpo = (await resposta.json()) as CorpoDoJob;
    if (typeof corpo?.job_id !== "string" || !corpo.job_id)
      throw new ProspectingError(
        "The local search engine accepted the search but didn't return the run's identifier.",
        502,
      );
    // Sem custo por lugar: o engine é da casa. O campo existe para a campanha
    // continuar guardando a MESMA forma de execução de sempre.
    return {
      id: corpo.job_id,
      status: estado(corpo),
      defaultDatasetId: corpo.job_id,
      usageTotalUsd: 0,
    };
  },
  async readSearch(_url, id: string): Promise<DadosDaExecucao> {
    const base = await baseDoEngineDaInstalacao();
    const corpo = await corpoDoJob(base, id);
    return {
      id: corpo.job_id as string,
      status: estado(corpo),
      // Os resultados vêm NO PRÓPRIO job (não há dataset separado como na Apify),
      // então o conjunto é o id da execução — mesma forma de `DadosDaExecucao`.
      defaultDatasetId: corpo.job_id as string,
      usageTotalUsd: 0,
    };
  },
  async readResults(_url, dataset: string, limit: number): Promise<Record<string, unknown>[]> {
    const base = await baseDoEngineDaInstalacao();
    const corpo = await corpoDoJob(base, dataset);
    const itens = Array.isArray(corpo.results) ? corpo.results : [];
    return itens
      .filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
      .slice(0, limit);
  },
};

/** A régua de credencial deste provedor: o HEALTH CHECK do engine DA INSTALAÇÃO. */
export async function validarCredencialLocalHttp(_chave: string): Promise<void> {
  const base = await baseDoEngineDaInstalacao();
  const resposta = await pedir(base, "/api/v1/health");
  let corpo: { status?: unknown };
  try {
    corpo = (await resposta.json()) as { status?: unknown };
  } catch {
    throw new ProspectingError(
      `The local search engine at ${base} responded to the health check with an unreadable body.`,
      502,
    );
  }
  if (corpo?.status !== "ok")
    throw new ProspectingError(
      `The local search engine at ${base} didn't confirm the health check. Check PROSPECTING_LOCAL_HTTP_URL.`,
      502,
    );
}
