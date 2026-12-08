import { randomUUID } from "node:crypto";

import type { ProductFields, RoundPlan } from "@/lib/catalogo/feed";
import { deleteFromBucket } from "@/lib/catalogo/fotos-no-bucket";
import { storePhotosByUrl } from "@/lib/catalogo/fotos-por-url";




export interface ProductRow {
  id: string;
  organization_id: string;
  codigo: string;
  nome: string;
  descricao: string | null;
  preco_cents: number;
  moeda: string;
  origem: string;
  id_externo: string;
  ativo: boolean;
  fotos?: string[];
  quantidade?: number;
}


export interface UpdateFields {
  nome?: string;
  descricao?: string;
  preco_cents?: number;

  fotos?: string[];
  quantidade?: number;
  ativo?: true;
}


export interface FeedDatabase {
  criar(row: ProductRow): Promise<string | null>;
  atualizar(id: string, fields: UpdateFields): Promise<string | null>;
  desativar(ids: readonly string[]): Promise<string | null>;
}

export interface ApplyFailure {
  referencia: string;
  motivo: string;
}

export interface ApplyResult {
  criados: string[];
  atualizados: string[];
  desativados: string[];
  falhas: ApplyFailure[];
}

export interface ApplyContext {
  orgId: string;

  moeda: string;
  t: (text: string) => string;

  requestId: string;
}

export async function applyPlan(
  database: FeedDatabase,
  plan: RoundPlan,
  ctx: ApplyContext,
): Promise<ApplyResult> {
  const result: ApplyResult = { criados: [], atualizados: [], desativados: [], falhas: [] };


  const storePhotos = async (
    productId: string,
    urls: readonly string[],
  ): Promise<{ ok: true; caminhos: string[] } | { ok: false; motivo: string }> => {
    const saved = await storePhotosByUrl({ orgId: ctx.orgId, produtoId: productId, urls, t: ctx.t });
    if (!saved.ok) return { ok: false, motivo: saved.motivo };
    return { ok: true, caminhos: saved.caminhos };
  };

  for (const item of plan.criar) {
    const id = randomUUID();
    let paths: string[] | undefined;
    if (item.fotos && item.fotos.length > 0) {
      const photos = await storePhotos(id, item.fotos);
      if (!photos.ok) {
        result.falhas.push({ referencia: item.id_externo, motivo: photos.motivo });
        continue;
      }
      paths = photos.caminhos;
    }

    const error = await database.criar({
      id,
      organization_id: ctx.orgId,
      codigo: item.codigo,
      nome: item.nome,
      descricao: item.descricao,
      preco_cents: item.preco_cents,
      moeda: ctx.moeda,
      origem: "feed",
      id_externo: item.id_externo,
      ativo: true,
      ...(paths && paths.length > 0 ? { fotos: paths } : {}),
      ...(item.quantidade !== null ? { quantidade: item.quantidade } : {}),
    });

    if (error !== null) {


      if (paths && paths.length > 0) {
        await deleteFromBucket(ctx.orgId, id, paths, ctx.requestId);
      }
      result.falhas.push({ referencia: item.id_externo, motivo: error });
      continue;
    }
    result.criados.push(item.id_externo);
  }

  for (const item of plan.atualizar) {
    const fields: UpdateFields = {};
    if (item.campos.nome !== undefined) fields.nome = item.campos.nome;
    if (item.campos.descricao !== undefined) fields.descricao = item.campos.descricao;
    if (item.campos.preco_cents !== undefined) fields.preco_cents = item.campos.preco_cents;
    if (item.campos.quantidade !== undefined) fields.quantidade = item.campos.quantidade;

    if (item.campos.fotos !== undefined) {
      const photos = await storePhotos(item.id, item.campos.fotos);
      if (!photos.ok) {
        result.falhas.push({ referencia: item.id_externo, motivo: photos.motivo });
        continue;
      }
      if (photos.caminhos.length > 0) fields.fotos = photos.caminhos;
    }



    const query: UpdateFields = item.mudou.includes("ativo") ? { ...fields, ativo: true } : fields;

    const error = await database.atualizar(item.id, query);
    if (error !== null) {
      result.falhas.push({ referencia: item.id_externo, motivo: error });
      continue;
    }
    result.atualizados.push(item.id_externo);
  }

  if (plan.desativar.length > 0) {
    const ids = plan.desativar.map((item) => item.id);
    const error = await database.desativar(ids);
    if (error !== null) {
      for (const item of plan.desativar) {
        result.falhas.push({ referencia: item.id_externo, motivo: error });
      }
    } else {
      result.desativados.push(...plan.desativar.map((item) => item.id_externo));
    }
  }

  return result;
}


export const FEED_WRITABLE_FIELDS: (keyof ProductFields)[] = [
  "nome",
  "descricao",
  "preco_cents",
  "fotos",
  "quantidade",
];
