import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { invalidateOrganization, invalidateUser } from "@/lib/auth/cache-curto";
import { estaSuspensa } from "@/lib/organizacao/operante";
import {
  disconnectInventoriedChannels,
  inventoryOrganizationChannels,
  tombstoneInventory,
  type TombstonedChannel,
  type ChannelInventory,
} from "@/lib/channels/desligar-da-organizacao";
import { synchronize } from "@/lib/cobranca/sincronizar";
import { logger } from "@/lib/logger";
import { NuvemshopApiClient } from "@/lib/nuvemshop/api-client";
import { desligarSessaoDeVozNoTransporte } from "@/lib/voice/desparear";
import { getWacallsClient } from "@/lib/wacalls/client";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

export type DesfechoExterno = "ok" | "falhou" | "nao_se_aplica";

export interface ResultadoDaExclusao {
  organizacao: string;
  slug: string;
  contagens: Record<string, number>;
  canais: Array<{ id: string; provedor: string; desfecho: DesfechoExterno; motivo?: string }>;
  voz: DesfechoExterno;
  nuvemshop: DesfechoExterno;
  arquivos: { encontrados: number; removidos: number; falhas: number };
  usuarios: { removidos: string[]; mantidos: Array<{ id: string; motivo: string }> };
}

export class ExclusaoRecusada extends Error {
  constructor(
    public readonly codigo:
      | "not_found"
      | "state_conflict"
      | "exclusao_com_cobranca_pendente"
      | "exclusao_com_assinatura_viva"
      | "provedor_indisponivel"
      | "confirmacao_divergente"
      | "motivo_curto",
    message: string,
  ) {
    super(message);
    this.name = "ExclusaoRecusada";
  }
}

export class ExclusaoInterrompida extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExclusaoInterrompida";
  }
}

interface TombstoneOfDeletion {
  slug: string;
  contagens?: Record<string, number>;
  membros?: string[];
  inventario_externo?: {
    canais?: TombstonedChannel[];
    nuvemshop_store_id?: string | null;
  };
}

interface Entry {
  orgId: string;
  atorId: string;
  confirmacao: string;
  motivo: string;
  requestId: string;
}

const BATCH_OF_STORAGE = 100;
const PAGE_OF_INVENTORY = 500;

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const MESSAGE_OF_BILLING =
  "This company is suspended for non-payment. Deleting it would leave the subscription charging at the provider: resolve the billing first.";

const MESSAGE_OF_PROVIDER_UNAVAILABLE =
  "Couldn't confirm with the billing provider whether this company still has an active subscription. Nothing was deleted. Try again; if it persists, check the provider connection in Billing.";

const MESSAGE_OF_SUBSCRIPTION_LIVE =
  "This company still has an active subscription with the billing provider. Cancel the subscription before deleting: deleting it now would leave the provider charging with nobody here to cancel.";

async function disableVoice(orgId: string, sessionOfVoice: string | null): Promise<DesfechoExterno> {
  const wacalls = getWacallsClient();
  if (!wacalls || !sessionOfVoice) return "nao_se_aplica";
  try {
    await desligarSessaoDeVozNoTransporte(wacalls, sessionOfVoice);
    return "ok";
  } catch (err) {
    logger.warn("[exclusao] falha ao desligar a voz", {
      organization_id: orgId,
      erro: messageOf(err),
    });
    return "falhou";
  }
}

interface StoreInventoried {
  storeId: string;
  /** Decifrado antes da transação; `null` quando a credencial não abriu. */
  accessToken: string | null;
  webhookIds: number[];
}

async function inventoryNuvemshop(
  admin: SupabaseClient,
  orgId: string,
): Promise<StoreInventoried | null> {
  const { data } = await admin
    .from("tenant_integrations")
    .select("oauth_access_token_encrypted, store_metadata, webhook_subscriptions")
    .eq("organization_id", orgId)
    .eq("provider", "nuvemshop")
    .maybeSingle();
  const row = data as {
    oauth_access_token_encrypted: string | null;
    store_metadata: { store_id?: string | number } | null;
    webhook_subscriptions: Record<string, { id: number | null }> | null;
  } | null;
  if (!row?.oauth_access_token_encrypted || !row.store_metadata?.store_id) return null;
  let accessToken: string | null = null;
  try {
    accessToken = await decryptWebhookSecret(admin, row.oauth_access_token_encrypted);
  } catch (err) {
    logger.warn("[exclusao] credencial da Nuvemshop ilegível", {
      organization_id: orgId,
      erro: messageOf(err),
    });
  }
  const webhookIds = Object.values(row.webhook_subscriptions ?? {})
    .map((a) => a?.id)
    .filter((id): id is number => typeof id === "number");
  return { storeId: String(row.store_metadata.store_id), accessToken, webhookIds };
}

async function disableNuvemshop(
  orgId: string,
  store: StoreInventoried | null,
): Promise<DesfechoExterno> {
  if (!store) return "nao_se_aplica";
  if (!store.accessToken) return "falhou";
  const client = new NuvemshopApiClient({ storeId: store.storeId, accessToken: store.accessToken });
  let failed = false;
  for (const id of store.webhookIds) {
    try {
      await client.deleteWebhook(id);
    } catch (err) {
      failed = true;
      logger.warn("[exclusao] falha ao remover um webhook da Nuvemshop", {
        organization_id: orgId,
        erro: messageOf(err),
      });
    }
  }
  return failed ? "falhou" : "ok";
}

async function clearFiles(
  admin: SupabaseClient,
  orgId: string,
): Promise<ResultadoDaExclusao["arquivos"]> {
  let foundItems = 0;
  let removedItems = 0;
  let failures = 0;
  let cursor: { bucket_id: string; name: string } | null = null;
  for (;;) {
    const { data, error } = await admin.rpc("fn_arquivos_da_organizacao", {
      p_org: orgId,
      p_apos_bucket: cursor?.bucket_id ?? null,
      p_apos_nome: cursor?.name ?? null,
      p_limite: PAGE_OF_INVENTORY,
    });
    if (error) {
      logger.warn("[exclusao] inventário do Storage falhou", {
        organization_id: orgId,
        erro: error.message,
      });
      return { encontrados: foundItems, removidos: removedItems, falhas: failures + 1 };
    }
    const page = (data ?? []) as Array<{ bucket_id: string; name: string }>;
    foundItems += page.length;
    const byBucket = new Map<string, string[]>();
    for (const o of page) {
      byBucket.set(o.bucket_id, [...(byBucket.get(o.bucket_id) ?? []), o.name]);
    }
    for (const [bucket, names] of byBucket) {
      for (let i = 0; i < names.length; i += BATCH_OF_STORAGE) {
        const batch = names.slice(i, i + BATCH_OF_STORAGE);
        const { error: remErr } = await admin.storage.from(bucket).remove(batch);
        if (remErr) failures += batch.length;
        else removedItems += batch.length;
      }
    }
    if (page.length < PAGE_OF_INVENTORY) break;
    cursor = page[page.length - 1]!;
  }
  return { encontrados: foundItems, removidos: removedItems, falhas: failures };
}

async function removeLogins(
  admin: SupabaseClient,
  candidates: string[],
): Promise<ResultadoDaExclusao["usuarios"]> {
  const removedItemsLocal: string[] = [];
  const retainedItems: Array<{ id: string; motivo: string }> = [];
  for (const id of candidates) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error && (error as { status?: number }).status === 404) {
      removedItemsLocal.push(id);
      continue;
    }
    if (error) retainedItems.push({ id, motivo: error.message });
    else removedItemsLocal.push(id);
  }
  return { removidos: removedItemsLocal, mantidos: retainedItems };
}

export async function excluirOrganizacao(
  admin: SupabaseClient,
  entry: Entry,
): Promise<ResultadoDaExclusao> {
  const reason = entry.motivo.trim();
  if (reason.length < 10) {
    throw new ExclusaoRecusada(
      "motivo_curto",
      "Enter the reason for the deletion (at least 10 characters).",
    );
  }

  const { data: org, error: orgErr } = await admin
    .from("organizations")
    .select("id, slug, status, suspended_kind")
    .eq("id", entry.orgId)
    .maybeSingle();
  if (orgErr) throw new Error(`exclusao_leitura: ${orgErr.message}`);
  if (!org) return resume(admin, entry);
  if (!estaSuspensa(org.status)) {
    throw new ExclusaoRecusada(
      "state_conflict",
      "Only a suspended organization can be deleted. Suspend it first.",
    );
  }
  if (org.suspended_kind === "cobranca") {
    throw new ExclusaoRecusada("exclusao_com_cobranca_pendente", MESSAGE_OF_BILLING);
  }
  if (entry.confirmacao !== org.slug) {
    throw new ExclusaoRecusada(
      "confirmacao_divergente",
      "The confirmation doesn't match the organization's identifier.",
    );
  }

  const reread = await synchronize(admin, entry.orgId);
  if (reread.tipo === "falhou") {
    throw new ExclusaoRecusada("provedor_indisponivel", MESSAGE_OF_PROVIDER_UNAVAILABLE);
  }

  const inventory = await inventoryOrganizationChannels(admin, entry.orgId);
  const storeLocal = await inventoryNuvemshop(admin, entry.orgId);

  let rpc: { data: unknown; error: { code?: string; message: string } | null };
  try {
    rpc = await admin.rpc("fn_excluir_organizacao", {
      p_org: entry.orgId,
      p_actor: entry.atorId,
      p_confirmacao: entry.confirmacao,
      p_motivo: reason,
      p_request_id: entry.requestId,
    });
  } catch (err) {
    throw new ExclusaoInterrompida(`exclusao_banco_sem_resposta: ${messageOf(err)}`);
  }
  const rpcErr = rpc.error;
  if (rpcErr) {
    if (rpcErr.code === "PT409" && rpcErr.message === "organizacao_com_cobranca_pendente")
      throw new ExclusaoRecusada("exclusao_com_cobranca_pendente", MESSAGE_OF_BILLING);
    if (rpcErr.code === "PT409" && rpcErr.message === "organizacao_com_assinatura_viva")
      throw new ExclusaoRecusada("exclusao_com_assinatura_viva", MESSAGE_OF_SUBSCRIPTION_LIVE);
    if (rpcErr.code === "PT409")
      throw new ExclusaoRecusada("state_conflict", "The organization is no longer suspended.");
    if (rpcErr.code === "PT404")
      throw new ExclusaoRecusada("not_found", "Organization not found.");
    if (!rpcErr.code) throw new ExclusaoInterrompida(`exclusao_banco_sem_resposta: ${rpcErr.message}`);
    throw new Error(`exclusao_banco: ${rpcErr.message}`);
  }
  const database = rpc.data as {
    slug: string;
    contagens: Record<string, number>;
    usuarios_removiveis: string[];
  };

  return completeAfterOfCommit(admin, entry, {
    slug: database.slug,
    contagens: database.contagens ?? {},
    inventario: inventory,
    loja: storeLocal,
    removiveis: database.usuarios_removiveis ?? [],
    retomada: false,
  });
}

async function resume(admin: SupabaseClient, entryLocal: Entry): Promise<ResultadoDaExclusao> {
  const { data, error } = await admin
    .from("api_audit_log")
    .select("action, metadata")
    .eq("resource_type", "organization")
    .eq("resource_id", entryLocal.orgId)
    .in("action", ["organization.deleted", "organization.deletion_completed"]);
  if (error) throw new ExclusaoInterrompida(`exclusao_retomada_leitura: ${error.message}`);
  const rows = (data ?? []) as Array<{ action: string; metadata: TombstoneOfDeletion }>;
  const tombstone = rows.find((l) => l.action === "organization.deleted")?.metadata;
  if (!tombstone || rows.some((l) => l.action === "organization.deletion_completed")) {
    throw new ExclusaoRecusada("not_found", "Organization not found.");
  }
  if (entryLocal.confirmacao !== tombstone.slug) {
    throw new ExclusaoRecusada(
      "confirmacao_divergente",
      "The confirmation doesn't match the organization's identifier.",
    );
  }

  const { data: removableItems, error: logErr } = await admin.rpc("fn_logins_sem_vinculo", {
    p_users: tombstone.membros ?? [],
  });
  if (logErr) throw new ExclusaoInterrompida(`exclusao_retomada_logins: ${logErr.message}`);

  const storeId = tombstone.inventario_externo?.nuvemshop_store_id;
  return completeAfterOfCommit(admin, entryLocal, {
    slug: tombstone.slug,
    contagens: tombstone.contagens ?? {},
    inventario: tombstoneInventory(tombstone.inventario_externo?.canais ?? []),
    loja: storeId ? { storeId, accessToken: null, webhookIds: [] } : null,
    removiveis: (removableItems ?? []) as string[],
    retomada: true,
  });
}

async function completeAfterOfCommit(
  admin: SupabaseClient,
  entryLocal2: Entry,
  after: {
    slug: string;
    contagens: Record<string, number>;
    inventario: ChannelInventory;
    loja: StoreInventoried | null;
    removiveis: string[];
    retomada: boolean;
  },
): Promise<ResultadoDaExclusao> {
  try {
    invalidateOrganization(entryLocal2.orgId);

    const channels = await disconnectInventoriedChannels(after.inventario);
    const voice = await disableVoice(entryLocal2.orgId, after.inventario.sessaoDeVoz);
    const nuvemshop = await disableNuvemshop(entryLocal2.orgId, after.loja);

    const files = await clearFiles(admin, entryLocal2.orgId);
    const users = await removeLogins(admin, after.removiveis);
    invalidateUser(...users.removidos);

    const output: ResultadoDaExclusao = {
      organizacao: entryLocal2.orgId,
      slug: after.slug,
      contagens: after.contagens,
      canais: channels,
      voz: voice,
      nuvemshop,
      arquivos: files,
      usuarios: users,
    };

    await audit({
      action: "organization.deletion_completed",
      actorUserId: entryLocal2.atorId,
      actingAsPlatformAdmin: true,
      bypassedRls: true,
      organizationId: null,
      resourceType: "organization",
      resourceId: entryLocal2.orgId,
      requestId: entryLocal2.requestId,
      metadata: {
        slug: output.slug,
        retomada: after.retomada,
        canais: output.canais,
        voz: output.voz,
        nuvemshop: output.nuvemshop,
        arquivos: output.arquivos,
        usuarios_removidos: output.usuarios.removidos.length,
        usuarios_mantidos: output.usuarios.mantidos.length,
      },
    });

    return output;
  } catch (err) {
    throw new ExclusaoInterrompida(`exclusao_depois_do_commit: ${messageOf(err)}`);
  }
}
