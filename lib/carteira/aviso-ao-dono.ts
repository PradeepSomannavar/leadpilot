
import { portaDaAplicacao } from "@/lib/db";
import { traduzir } from "@/lib/i18n/dicionario";
import { normalizarIdioma, type Idioma } from "@/lib/i18n/idiomas";
import type { EventHandler, EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { donoQualificado } from "@/lib/carteira/dono";
import { createAdminClient } from "@/lib/supabase/admin";
import { criarTarefaInterna } from "@/lib/tarefas/criar-tarefa";

export const CARTEIRA_AVISO_KEY = "carteira.aviso-ao-dono";


export const TITULO_DO_AVISO = "A client from your portfolio spoke with another rep: {{contact.name}}";

export type DecisaoDoAviso =
  | "cria_tarefa"
  | "sem_carteira"
  | "sem_atendente"
  | "dono_quem_atende"
  | "tarefa_ja_aberta";


export function decidirAvisoDeCarteira(entry: {
  donoId: string | null;
  atendenteId: string | null;
  tarefaAberta: boolean;
}): DecisaoDoAviso {
  if (!entry.donoId) return "sem_carteira";
  if (!entry.atendenteId) return "sem_atendente";
  if (entry.atendenteId === entry.donoId) return "dono_quem_atende";
  if (entry.tarefaAberta) return "tarefa_ja_aberta";
  return "cria_tarefa";
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

const result = (status: HandlerResult["status"], detail?: string): HandlerResult => ({
  consumer_key: CARTEIRA_AVISO_KEY,
  status,
  detail,
});


const failed = (detail: string): HandlerResult => ({
  consumer_key: CARTEIRA_AVISO_KEY,
  status: "error",
  detail,
});

type ReadClient = {
  id: string;
  carteira_user_id: string | null;
  name: string | null;
  display_name: string | null;
};

async function handle(row: EventRow): Promise<HandlerResult> {
  const contactId = text(row.payload?.contact_id);
  const conversationId = text(row.payload?.conversation_id);
  if (!contactId) return result("skipped", "sem_contato");
  if (!conversationId) return result("skipped", "sem_conversa");

  const admin = createAdminClient();

  const { data: contact, error: errorOfContact } = await admin
    .from("contacts")
    .select("id, carteira_user_id, name, display_name")
    .eq("id", contactId)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (errorOfContact) return failed(`reading the contact failed: ${errorOfContact.message}`);
  const customer = contact as ReadClient | null;
  if (!customer) return result("skipped", "contato_nao_encontrado");

  const { data: conversation, error: errorOfConversation } = await admin
    .from("conversations")
    .select("id, assigned_to_user_id")
    .eq("id", conversationId)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  if (errorOfConversation) return failed(`reading the conversation failed: ${errorOfConversation.message}`);



  const ownerStored = text(customer.carteira_user_id);
  const ownerId =
    ownerStored && (await donoQualificado(admin, row.organization_id, ownerStored)) ? ownerStored : null;
  const attendantId = text((conversation as { assigned_to_user_id?: string | null } | null)?.assigned_to_user_id);

  let decision = decidirAvisoDeCarteira({ donoId: ownerId, atendenteId: attendantId, tarefaAberta: false });
  if (decision !== "cria_tarefa") return result("skipped", decision);


  const { data: open, error: errorOfTasks } = await admin
    .from("crm_tasks")
    .select("id")
    .eq("organization_id", row.organization_id)
    .eq("contact_id", contactId)
    .eq("assigned_to", ownerId!)
    .in("status", ["pending", "in_progress"])
    .limit(1);
  if (errorOfTasks) return failed(`looking up the open task failed: ${errorOfTasks.message}`);

  decision = decidirAvisoDeCarteira({
    donoId: ownerId,
    atendenteId: attendantId,
    tarefaAberta: (open ?? []).length > 0,
  });
  if (decision !== "cria_tarefa") return result("skipped", decision);



  const { data: org } = await admin
    .from("organizations")
    .select("locale")
    .eq("id", row.organization_id)
    .maybeSingle();
  const language: Idioma = normalizarIdioma((org as { locale?: string | null } | null)?.locale);

  const created = await criarTarefaInterna(portaDaAplicacao(), {
    organizationId: row.organization_id,
    titulo: traduzir(TITULO_DO_AVISO, language),
    venceEmDias: 0,
    atribuirA: { usuario_id: ownerId! },
    prioridade: "high",
    contactId,
    origem: "carteira:aviso",
  });
  if (!created.ok) {
    return created.codigo === "falha"
      ? failed(`task didn't go in: ${created.erro ?? "sem detalhe"}`)
      : result("skipped", `tarefa_${created.codigo}`);
  }
  return result("ok", `tarefa_criada:${created.tarefa_id}`);
}

export const avisoAoDonoDaCarteira: EventHandler = {
  key: CARTEIRA_AVISO_KEY,


  naOrgParada: "roda",
  events: ["message.received"],
  handle,
};
