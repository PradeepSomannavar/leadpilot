
import { pipelineConfigPatchSchema } from "@/lib/schemas/settings";

export interface EntradaDoInboxDeclarada {

  ativa: boolean;

  stage_id: string | null;
}


export function entradaDoInboxDeclarada(settings: unknown): EntradaDoInboxDeclarada {
  const raw = (settings as { entrada_do_inbox?: unknown } | null | undefined)?.entrada_do_inbox;
  const read = pipelineConfigPatchSchema.shape.entrada_do_inbox.safeParse(raw);
  if (!read.success || !read.data) return { ativa: false, stage_id: null };
  const stageId = read.data.stage_id;
  return {
    ativa: read.data.ativa === true,
    stage_id: typeof stageId === "string" && stageId !== "" ? stageId : null,
  };
}
