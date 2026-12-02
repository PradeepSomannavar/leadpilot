
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";


const BUCKET = "internal-media";


interface SourceAttachment {
  id: string;
  field_key: string;
  file_name: string;
  file_size: number | string;
  mime_type: string;
  storage_path: string;
  created_by: string | null;
}


interface DestinationAttachment {
  organization_id: string;
  lead_id: string;
  field_key: string;
  file_name: string;
  file_size: number;
  mime_type: string;
  storage_path: string;
  created_by: string | null;
}

export interface ResultadoDaCopiaDeAnexos {
  copiados: number;

  falhas: number;
}

export interface ArgsDaCopiaDeAnexos {
  organizationId: string;
  origemLeadId: string;
  destinoLeadId: string;
}


export type CopiarObjetoDoStorage = (
  of: string,
  to: string,
) => Promise<{ error: { message: string } | null }>;

function copiarPeloAdmin(): CopiarObjetoDoStorage {
  return (of, to) => createAdminClient().storage.from(BUCKET).copy(of, to);
}


export { copiarPeloAdmin as copiarObjetoPeloAdmin };


function extensionOfPath(path: string): string {
  const name = path.split("/").pop() ?? "";
  const point = name.lastIndexOf(".");
  return point > 0 ? name.slice(point) : "";
}


export async function copiarAnexosDoClone(
  db: SupabaseClient,
  args: ArgsDaCopiaDeAnexos,
  copyObject?: CopiarObjetoDoStorage,
): Promise<ResultadoDaCopiaDeAnexos> {
  const { data, error } = await db
    .from("crm_lead_attachments")
    .select("id, field_key, file_name, file_size, mime_type, storage_path, created_by")
    .eq("organization_id", args.organizationId)
    .eq("lead_id", args.origemLeadId);

  if (error) {
    logger.warn("[anexos-do-clone] anexos da origem não lidos; o card nasce sem eles", {
      organizationId: args.organizationId,
      origemLeadId: args.origemLeadId,
      erro: error.message,
    });
    return { copiados: 0, falhas: 0 };
  }

  const attachments = (data ?? []) as SourceAttachment[];
  if (attachments.length === 0) return { copiados: 0, falhas: 0 };

  const copy = copyObject ?? copiarPeloAdmin();
  const newLocal: DestinationAttachment[] = [];
  let failures = 0;

  for (const attachment of attachments) {


    const newId = randomUUID();
    const newPath =
      `${args.organizationId}/leads/${args.destinoLeadId}/${attachment.field_key}/` +
      `${newId}${extensionOfPath(attachment.storage_path)}`;

    try {
      const copyLocal = await copy(attachment.storage_path, newPath);
      if (copyLocal.error) throw new Error(copyLocal.error.message);
    } catch (errorLocal) {
      failures += 1;
      logger.warn("[anexos-do-clone] arquivo não copiado no Storage", {
        origemLeadId: args.origemLeadId,
        destinoLeadId: args.destinoLeadId,
        attachmentId: attachment.id,
        erro: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
      });
      continue;
    }

    newLocal.push({
      organization_id: args.organizationId,
      lead_id: args.destinoLeadId,
      field_key: attachment.field_key,
      file_name: attachment.file_name,
      file_size: Number(attachment.file_size) || 0,
      mime_type: attachment.mime_type,
      storage_path: newPath,


      created_by: attachment.created_by,
    });
  }

  if (newLocal.length === 0) return { copiados: 0, falhas: failures };

  const { error: insertErr } = await db.from("crm_lead_attachments").insert(newLocal);
  if (insertErr) {


    logger.warn("[anexos-do-clone] linhas do anexo não gravadas no card novo", {
      origemLeadId: args.origemLeadId,
      destinoLeadId: args.destinoLeadId,
      quantidade: newLocal.length,
      erro: insertErr.message,
    });
    return { copiados: 0, falhas: failures + newLocal.length };
  }

  return { copiados: newLocal.length, falhas: failures };
}
