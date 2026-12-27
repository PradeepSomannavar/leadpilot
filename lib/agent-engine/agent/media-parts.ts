
import type { SupabaseClient } from "@supabase/supabase-js";

import type { LeadContextMessage } from "@/lib/agent-engine/edge/crm/get-lead-context";
import { modelCapabilities } from "@/lib/agent-engine/edge/llm/capabilities";
import { effectiveVision } from "@/lib/ai/points/capability-in-effective";



export type NativeMediaPart = { type: "file"; data: Buffer; mediaType: string };

export interface BuildNativeMediaPartsArgs {
  messages: LeadContextMessage[];
  provider: string;
  model: string;
  multimodalInput: boolean;

  verImagens?: boolean;
  admin: SupabaseClient;

  maxItems?: number;
}

export async function buildNativeMediaParts(args: BuildNativeMediaPartsArgs): Promise<NativeMediaPart[]> {
  if (!args.multimodalInput) return [];


  const catalog = async (): Promise<boolean | null> => {
    const { data } = await args.admin
      .from("ai_models")
      .select("supports_vision")
      .eq("provider", args.provider)
      .eq("model_id", args.model)
      .is("deprecated_at", null)
      .maybeSingle();
    return (data?.supports_vision as boolean | null) ?? null;
  };
  const caps = {
    image:
      args.verImagens !== false &&
      (await effectiveVision({ provider: args.provider, modelId: args.model, catalogo: catalog })).enxerga,
    pdf: modelCapabilities(args.provider, args.model).pdf,
  };
  if (!caps.image && !caps.pdf) return [];

  const maxItems = args.maxItems ?? 1;


  const latestInbound = [...args.messages].reverse().find((m) => m.direction === "inbound");
  const candidates = latestInbound?.media_storage_path ? [latestInbound].slice(0, maxItems) : [];



  const parts: NativeMediaPart[] = [];
  // ponytail: esta camada é aprimoramento, não caminho crítico — o derivado textual
  // (já embutido no contexto via LeadContextMessage) é o fallback universal.
  try {
    for (const m of candidates) {
      try {
        const mime = (m.media_mime ?? "").split(";")[0]!.trim().toLowerCase();
        const isImage = m.type === "image" && mime.startsWith("image/") && caps.image;
        const isPdf = m.type === "document" && mime === "application/pdf" && caps.pdf;
        if (!isImage && !isPdf) continue;

        const dl = await args.admin.storage.from("whatsapp-media").download(m.media_storage_path!);
        if (dl.error || !dl.data) continue;


        const bytes = Buffer.from(await dl.data.arrayBuffer());

        parts.push({ type: "file", data: bytes, mediaType: isImage ? mime : "application/pdf" });
      } catch {
        continue;
      }
    }
  } catch {
    return parts;
  }
  return parts;
}
