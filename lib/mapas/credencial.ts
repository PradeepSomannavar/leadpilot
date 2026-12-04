
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { logger } from "@/lib/logger";
import { decryptWebhookSecret, encryptWebhookSecret } from "@/lib/webhooks/secrets";

import {
  geocodificarReverso,
  idiomaDaConsulta,
  type EnderecoAproximado,
  type ResultadoDaGeocodificacao,
} from "./geocodificacao";

export const PROVEDOR_DE_MAPAS = "google_maps" as const;


export const chaveDeMapasSchema = z
  .string()
  .trim()
  .min(20)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);

export interface EstadoDaChaveDeMapas {
  configurada: boolean;
  ultimos4: string | null;
  atualizadaEm: string | null;
}

export async function estadoDaChaveDeMapas(
  admin: SupabaseClient,
  organizationId: string,
): Promise<EstadoDaChaveDeMapas> {
  const { data, error } = await admin
    .from("map_provider_credentials")
    .select("api_key_last4, updated_at")
    .eq("organization_id", organizationId)
    .eq("provider", PROVEDOR_DE_MAPAS)
    .maybeSingle();
  if (error) throw new Error(`reading the maps key failed: ${error.message}`);
  const row = data as { api_key_last4: string; updated_at: string } | null;
  return {
    configurada: Boolean(row),
    ultimos4: row?.api_key_last4 ?? null,
    atualizadaEm: row?.updated_at ?? null,
  };
}


export async function lerChaveDeMapas(admin: SupabaseClient, organizationId: string): Promise<string | null> {
  try {
    const { data, error } = await admin
      .from("map_provider_credentials")
      .select("api_key_encrypted")
      .eq("organization_id", organizationId)
      .eq("provider", PROVEDOR_DE_MAPAS)
      .maybeSingle();
    if (error) {
      logger.warn("[mapas] leitura da chave falhou", { organization_id: organizationId, error: error.message });
      return null;
    }
    const encrypted = (data as { api_key_encrypted: string | null } | null)?.api_key_encrypted;
    if (!encrypted) return null;
    return await decryptWebhookSecret(admin, encrypted);
  } catch (err) {
    logger.warn("[mapas] leitura da chave falhou", {
      organization_id: organizationId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

export type ResultadoDeGravacao = { ok: true; ultimos4: string } | { ok: false; erro: "cifra_indisponivel" | "erro_ao_gravar"; detalhe?: string };

export async function guardarChaveDeMapas(
  admin: SupabaseClient,
  input: { organizationId: string; chave: string; atorId: string },
): Promise<ResultadoDeGravacao> {
  const encrypted = await encryptWebhookSecret(admin, input.chave);

  if (!encrypted) return { ok: false, erro: "cifra_indisponivel" };
  const last4 = input.chave.slice(-4);
  // `upsert` sobre o índice único `(organization_id, provider)`: trocar a chave
  // é gravar de novo, e um `update` casaria zero linhas em quem nunca gravou.
  const { error } = await admin.from("map_provider_credentials").upsert(
    {
      organization_id: input.organizationId,
      provider: PROVEDOR_DE_MAPAS,
      api_key_encrypted: encrypted,
      api_key_last4: last4,
      updated_by: input.atorId,
    },
    { onConflict: "organization_id,provider" },
  );
  if (error) return { ok: false, erro: "erro_ao_gravar", detalhe: error.message };
  return { ok: true, ultimos4: last4 };
}


export async function removerChaveDeMapas(admin: SupabaseClient, organizationId: string): Promise<boolean> {
  const { data, error } = await admin
    .from("map_provider_credentials")
    .delete()
    .eq("organization_id", organizationId)
    .eq("provider", PROVEDOR_DE_MAPAS)
    .select("id");
  if (error) throw new Error(`removing the maps key failed: ${error.message}`);
  return (data ?? []).length > 0;
}

async function localeOfOrganization(admin: SupabaseClient, organizationId: string): Promise<string | null> {
  const { data } = await admin.from("organizations").select("locale").eq("id", organizationId).maybeSingle();
  return (data as { locale: string | null } | null)?.locale ?? null;
}


export async function testarChaveDeMapas(
  admin: SupabaseClient,
  organizationId: string,
  key: string,
  point: { latitude: number; longitude: number },
): Promise<ResultadoDaGeocodificacao> {
  const language = idiomaDaConsulta(await localeOfOrganization(admin, organizationId));
  return geocodificarReverso(key, point, { idioma: language });
}


export async function enderecoAproximadoDoPino(
  admin: SupabaseClient,
  organizationId: string,
  point: { latitude: number; longitude: number },
  options: { fetchImpl?: typeof fetch } = {},
): Promise<EnderecoAproximado | null> {
  const key = await lerChaveDeMapas(admin, organizationId);
  if (!key) return null;
  try {
    const language = idiomaDaConsulta(await localeOfOrganization(admin, organizationId));
    const r = await geocodificarReverso(key, point, { idioma: language, fetchImpl: options.fetchImpl });
    if (r.ok) return r.endereco;

    logger.warn("[mapas] pino sem endereço aproximado", {
      organization_id: organizationId,
      motivo: r.motivo,
      detalhe: r.detalhe,
    });
    return null;
  } catch (err) {
    logger.warn("[mapas] pino sem endereço aproximado", {
      organization_id: organizationId,
      motivo: "excecao",
      detalhe: err instanceof Error ? err.name : "erro",
    });
    return null;
  }
}
