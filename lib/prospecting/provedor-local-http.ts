import { destinationRejectionReason } from "@/lib/automation/destinos-internos-autorizados";

import { ProspectingError } from "./provider";
import type { DadosDaExecucao, ProvedorDeBusca } from "./provedor";
import type { SearchInput } from "./schema";

const TIMEOUT_MS = 20_000;

export function baseDoEngine(url: string): string {
  const raw = url.trim().replace(/\/+$/, "");
  if (!raw) throw new ProspectingError("Enter the local search engine's URL.");
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    throw new ProspectingError(
      `The local search engine's URL isn't valid: ${raw}. Use the full address, with http:// or https://.`,
    );
  }
  if (target.protocol !== "http:" && target.protocol !== "https:")
    throw new ProspectingError(
      `The local search engine's URL must start with http:// or https:// (received: ${raw}).`,
    );
  return raw;
}

export async function baseDoEngineDaInstalacao(): Promise<string> {
  const base = baseDoEngine(process.env.PROSPECTING_LOCAL_HTTP_URL ?? "");
  const rejection = await destinationRejectionReason(base, "instalacao");
  if (rejection)
    throw new ProspectingError(
      `The local search engine's address isn't an authorized destination (${rejection}). Adjust PROSPECTING_LOCAL_HTTP_URL or allow the destination in /admin/destinos-internos.`,
      422,
    );
  return base;
}

function statusOfEngine(status: string): string {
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

function state(bodyLocal: BodyOfJob): string {
  if (typeof bodyLocal.status !== "string" || !bodyLocal.status.trim())
    throw new ProspectingError("The local search engine responded without the run's state.", 502);
  return statusOfEngine(bodyLocal.status);
}

async function request(
  url: string,
  path: string,
  init?: { method?: string; body?: string },
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${url}${path}`, {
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
  if (!response.ok)
    throw new ProspectingError(
      response.status === 404
        ? "The local search engine doesn't know this search."
        : `Local search engine unavailable (HTTP ${response.status}).`,
      502,
    );
  return response;
}

interface BodyOfJob {
  job_id?: unknown;
  status?: unknown;
  results?: unknown;
}

async function bodyOfJob(url: string, id: string): Promise<BodyOfJob> {
  const responseLocal = await request(url, `/api/v1/jobs/${encodeURIComponent(id)}`);
  const bodyLocal2 = (await responseLocal.json()) as BodyOfJob;
  if (typeof bodyLocal2?.job_id !== "string" || !bodyLocal2.job_id)
    throw new ProspectingError(
      "The local search engine responded without the run's identifier.",
      502,
    );
  return bodyLocal2;
}

export const provedorLocalHttp: ProvedorDeBusca = {
  async startSearch(_url, input: SearchInput): Promise<DadosDaExecucao> {
    const base = await baseDoEngineDaInstalacao();
    const responseLocal2 = await request(base, "/api/v1/scrape", {
      method: "POST",
      body: JSON.stringify({
        keyword: `${input.niche} em ${input.location}`,
        lang: "pt-BR",
        max_depth: 1,
        timeout: 300,
      }),
    });
    const bodyLocal3 = (await responseLocal2.json()) as BodyOfJob;
    if (typeof bodyLocal3?.job_id !== "string" || !bodyLocal3.job_id)
      throw new ProspectingError(
        "The local search engine accepted the search but didn't return the run's identifier.",
        502,
      );
    return {
      id: bodyLocal3.job_id,
      status: state(bodyLocal3),
      defaultDatasetId: bodyLocal3.job_id,
      usageTotalUsd: 0,
    };
  },
  async readSearch(_url, id: string): Promise<DadosDaExecucao> {
    const base = await baseDoEngineDaInstalacao();
    const bodyLocal4 = await bodyOfJob(base, id);
    return {
      id: bodyLocal4.job_id as string,
      status: state(bodyLocal4),
      defaultDatasetId: bodyLocal4.job_id as string,
      usageTotalUsd: 0,
    };
  },
  async readResults(_url, dataset: string, limit: number): Promise<Record<string, unknown>[]> {
    const base = await baseDoEngineDaInstalacao();
    const bodyLocal5 = await bodyOfJob(base, dataset);
    const items = Array.isArray(bodyLocal5.results) ? bodyLocal5.results : [];
    return items
      .filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
      .slice(0, limit);
  },
};

/** A régua de credencial deste provedor: o HEALTH CHECK do engine DA INSTALAÇÃO. */
export async function validarCredencialLocalHttp(_key: string): Promise<void> {
  const base = await baseDoEngineDaInstalacao();
  const responseLocal3 = await request(base, "/api/v1/health");
  let bodyLocal6: { status?: unknown };
  try {
    bodyLocal6 = (await responseLocal3.json()) as { status?: unknown };
  } catch {
    throw new ProspectingError(
      `The local search engine at ${base} responded to the health check with an unreadable body.`,
      502,
    );
  }
  if (bodyLocal6?.status !== "ok")
    throw new ProspectingError(
      `The local search engine at ${base} didn't confirm the health check. Check PROSPECTING_LOCAL_HTTP_URL.`,
      502,
    );
}
