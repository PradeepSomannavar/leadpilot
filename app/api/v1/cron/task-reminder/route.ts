/** TASK DEADLINE REMINDER (#2529) — the scan. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { ensureConversation, sessaoProntaParaEnvio } from "@/lib/automation/start-conversation";
import { espacarEnvio } from "@/lib/automation/throttle";
import { contatosDonosDosExtras } from "@/lib/channels/contato-por-telefone";
import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";
import { logger } from "@/lib/logger";
import { truncar } from "@/lib/notifications/push_payload";
import { enviarPushAoUsuario } from "@/lib/notifications/web_push";
import { idsDeOrgsParadas, OrgNaoOperanteError } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  ANTCEDENCIAS_DE_TAREFA_MIN,
  TIPOS_DE_AVISO_DE_TAREFA,
  decidirLembreteDeTarefa,
  decidirWhatsappDoLembrete,
  lerPreferenciaDeLembrete,
  textoDoAvisoDeTarefa,
  type PreferenciaDeLembrete,
  type TipoDeAvisoDeTarefa,
} from "@/lib/tarefas/preferencia-de-lembrete";
import { HREF_MINHAS_TAREFAS } from "@/lib/tarefas/tipos";

export const dynamic = "force-dynamic";

/** Maximum lead time offered by the UI: nothing beyond it is a candidate. */
const MAIOR_JANELA_MIN = Math.max(...ANTCEDENCIAS_DE_TAREFA_MIN);

/** Maximum tasks examined per run. */
const LIMITE_DA_VARREDURA = 200;

/** How long an overdue task remains eligible for `task_overdue`. */
// ponytail: fixed 1-day floor. Remaining limitation: the 200 slots are still
// shared by EVERY open task in the ±24 h window (already-notified tasks, tasks from suspended orgs …
const FOLGA_DA_VENCIDA_MIN = 1440;

/** The query's deadline window — pure, so the test can lock down its meaning. */
export function janelaDaVarredura(agora: Date): { piso: string; corte: string } {
  return {
    piso: new Date(agora.getTime() - FOLGA_DA_VENCIDA_MIN * 60_000).toISOString(),
    corte: new Date(agora.getTime() + MAIOR_JANELA_MIN * 60_000).toISOString(),
  };
}

export interface TarefaLida {
  id: string;
  organization_id: string;
  assigned_to: string | null;
  due_date: string | null;
  status: string;
  title: string;
}

export interface LembreteDecidido {
  tarefa: TarefaLida;
  categoria: TipoDeAvisoDeTarefa;
}

/** The NOTICE OCCASION (#3639) — the lock's identity. */
export interface OcasiaoDoAviso {
  categoria: TipoDeAvisoDeTarefa;
  tarefaId: string;
    /** Recipient — the same `para_user_id` stored on the Central item. */
  responsavel: string | null;
    /** Deadline that triggered the notice, normalized; null = legacy notice. */
  prazo: string | null;
}

/** Existing item, in the slice read by the lock. */
export interface AvisoGravado {
  kind: string;
  ref_id: string | null;
  para_user_id: string | null;
  task_reminder_due_at: string | null;
}

/** Deadline as the KEY: the timestamp, not the text received from the database. */
export function prazoDaOcasiao(prazo: string | null | undefined): string | null {
  if (!prazo) return null;
  const ms = Date.parse(prazo);
  return Number.isNaN(ms) ? prazo : new Date(ms).toISOString();
}

/** Occasion the TASK requests NOW — the decision side. */
export function ocasiaoDaTarefa(tarefa: TarefaLida, categoria: TipoDeAvisoDeTarefa): OcasiaoDoAviso {
  return {
    categoria,
    tarefaId: tarefa.id,
    responsavel: tarefa.assigned_to,
    prazo: prazoDaOcasiao(tarefa.due_date),
  };
}

/** Occasion recorded by an EXISTING notice — the read side. */
export function ocasiaoDoAvisoSalvo(aviso: AvisoGravado): OcasiaoDoAviso | null {
    // A null `ref_id` means the notice has no reference (the scan doesn't include these, but the
    // function is public): with no task, there's no occasion to compare.
  if (!aviso.ref_id) return null;
  return {
    categoria: aviso.kind as TipoDeAvisoDeTarefa,
    tarefaId: aviso.ref_id,
    responsavel: aviso.para_user_id,
    prazo: prazoDaOcasiao(aviso.task_reminder_due_at),
  };
}

/** The "already notified" lock: the full occasion, as a string. */
export function chaveDoAviso(ocasiao: OcasiaoDoAviso): string {
    // `|` doesn't occur in kind, UUID, or ISO-8601: the key can't be ambiguous.
  return [ocasiao.categoria, ocasiao.tarefaId, ocasiao.responsavel ?? "", ocasiao.prazo ?? ""].join("|");
}

/** Occasions already represented by a Central item — the lock read, kept pure. */
export function chavesJaAvisadas(avisos: readonly AvisoGravado[]): Set<string> {
  const chaves = new Set<string>();
  for (const aviso of avisos) {
    const ocasiao = ocasiaoDoAvisoSalvo(aviso);
    if (ocasiao) chaves.add(chaveDoAviso(ocasiao));
  }
  return chaves;
}

/** Recipients for this run — pure, exported, no database. */
export function lembretesDaRodada(
  input: {
    tarefas: readonly TarefaLida[];
        /** Prefer the ASSIGNEE (`assigned_to`), from each task's metadata. */
    preferencias: ReadonlyMap<string, PreferenciaDeLembrete>;
        /** `${categoria}:${tarefaId}` pairs already represented by a Central item. */
    jaAvisados: ReadonlySet<string>;
        /** `${organization_id}:${user_id}` pairs with ACTIVE membership (`revoked_at` is null). */
    membrosAtivos: ReadonlySet<string>;
  },
  agora: Date,
): LembreteDecidido[] {
  const decididos: LembreteDecidido[] = [];
  for (const tarefa of input.tarefas) {
        // Without an assignee, there is nobody to notify — and the notice would land in Central with no
        // owner, creating noise that teaches people to ignore Central (same reason as …
    if (!tarefa.assigned_to) continue;
        // Revoking a member doesn't clear `assigned_to`: only someone still on the team of the TASK's
        // ORGANIZATION receives it — same rule as `send_email` (#2794) and …
    if (!input.membrosAtivos.has(`${tarefa.organization_id}:${tarefa.assigned_to}`)) continue;
    const preferencia = input.preferencias.get(tarefa.assigned_to) ?? lerPreferenciaDeLembrete(undefined);
    const categoria = decidirLembreteDeTarefa(tarefa, agora, preferencia);
    if (!categoria) continue;
        // The lock is for the OCCASION (#3639): a new assignee or deadline is a new notice;
        // the same occasion isn't repeated — even after being resolved in Central (#2529).
    if (input.jaAvisados.has(chaveDoAviso(ocasiaoDaTarefa(tarefa, categoria)))) continue;
    decididos.push({ tarefa, categoria });
  }
  return decididos;
}

/** A reminder's Central item — pure, so the test can pin its OWNER. */
export function avisoDaCentral({ tarefa, categoria }: LembreteDecidido) {
  return {
    organization_id: tarefa.organization_id,
    para_user_id: tarefa.assigned_to,
    kind: categoria,
    severity: "warn",
    title: textoDoAvisoDeTarefa(categoria, tarefa).corpo,
    ref_kind: "task",
    ref_id: tarefa.id,
    task_reminder_due_at: prazoDaOcasiao(tarefa.due_date),
  };
}

interface Rodada {
  examinadas: number;
  avisadas: number;
  pulados: Record<string, number>;
}

async function rodar(admin: ReturnType<typeof createAdminClient>, requestId: string): Promise<Rodada> {
  const agora = new Date();
  const { piso, corte } = janelaDaVarredura(agora);

    // A SUSPENDED ORGANIZATION READS NOTHING. Suspension has no exception in
    // CLAUDE.md, and a task reminder isn't a loophole:
  const paradas = new Set(await idsDeOrgsParadas(admin));

  const { data: tarefas, error: erroTarefas } = await admin
    .from("crm_tasks")
    .select("id, organization_id, assigned_to, due_date, status, title")
    .in("status", ["pending", "in_progress"])
    .not("assigned_to", "is", null)
    .not("due_date", "is", null)
    .gte("due_date", piso)
    .lte("due_date", corte)
    .order("due_date", { ascending: true })
    .limit(LIMITE_DA_VARREDURA);
  if (erroTarefas) throw new Error(`query_tarefas_failed: ${erroTarefas.message}`);

    // Suspended orgs are filtered HERE, not in SQL: chaining `.not(...)` on the
    // PostgREST builder breaks type inference (TS2589) in this repo. …
  const linhas = ((tarefas ?? []) as TarefaLida[]).filter(
    (tarefa) => !paradas.has(tarefa.organization_id),
  );
  const pulados: Record<string, number> = {};
  const pular = (motivo: string) => {
    pulados[motivo] = (pulados[motivo] ?? 0) + 1;
  };
  if (linhas.length === 0) return { examinadas: 0, avisadas: 0, pulados };

    // Metadata comes from `auth.users`, and this cron spans all organizations: the
    // same assignee with tasks across N rows costs ONE lookup.
  const responsaveis = [...new Set(linhas.map((t) => t.assigned_to as string))];
  const preferencias = new Map<string, PreferenciaDeLembrete>();
  for (const responsavel of responsaveis) {
    let metadata: unknown = undefined;
    try {
      const { data, error } = await admin.auth.admin.getUserById(responsavel);
      if (error) throw new Error(error.message);
      metadata = data.user?.user_metadata;
    } catch (err) {
      logger.warn("[task-reminder] preferência ilegível — usando o padrão", {
        user_id: responsavel,
        error: err instanceof Error ? err.message : String(err),
        requestId,
      });
    }
    preferencias.set(responsavel, lerPreferenciaDeLembrete(metadata));
  }

    // A query that didn't return isn't "nobody left": fail the whole run and notify
    // nobody, rather than notifying someone who may no longer belong to the company.
  const { data: vinculos, error: erroVinculos } = await admin
    .from("user_organizations")
    .select("organization_id, user_id")
    .in("user_id", responsaveis)
    .is("revoked_at", null);
  if (erroVinculos) throw new Error(`query_vinculos_failed: ${erroVinculos.message}`);
  const membrosAtivos = new Set(
    (vinculos ?? []).map((v) => `${v.organization_id as string}:${v.user_id as string}`),
  );

    // The slice is the OCCASION (#3639), not the `kind + ref_id` pair:
  const { data: avisos, error: erroAvisos } = await admin
    .from("agent_inbox_items")
    .select("kind, ref_id, para_user_id, task_reminder_due_at")
    .in("ref_id", linhas.map((t) => t.id))
    .in("kind", [...TIPOS_DE_AVISO_DE_TAREFA]);
  if (erroAvisos) throw new Error(`query_avisos_failed: ${erroAvisos.message}`);
  const jaAvisados = chavesJaAvisadas((avisos ?? []) as AvisoGravado[]);

  const decididos = lembretesDaRodada({ tarefas: linhas, preferencias, jaAvisados, membrosAtivos }, agora);
  let avisadas = 0;

  for (const { tarefa, categoria } of decididos) {
    const responsavel = tarefa.assigned_to as string;
    const texto = textoDoAvisoDeTarefa(categoria, tarefa);

        // IN-APP: the ASSIGNEE's Central item (`para_user_id`, 0689).
    const { error: erroInbox } = await admin
      .from("agent_inbox_items")
      .insert(avisoDaCentral({ tarefa, categoria }));
    if (erroInbox) {
      if (erroInbox.code === "23505") {
        pular("corrida_na_mesma_ocasiao");
        continue;
      }
      logger.error("[task-reminder] aviso na Central falhou", {
        organization_id: tarefa.organization_id,
        task_id: tarefa.id,
        error: erroInbox.message,
        requestId,
      });
      pular("aviso_falhou");
      continue;
    }

        // PUSH: the SAME path used for pushes on created tasks (`criarTarefaInterna`) —
        // subscribe the PERSON's device, not the organization:
    try {
      await enviarPushAoUsuario(tarefa.organization_id, responsavel, {
        title: texto.titulo,
        body: truncar(texto.corpo),
        tag: `task:${tarefa.id}`,
        href: HREF_MINHAS_TAREFAS,
      });
    } catch (err) {
      logger.warn("[task-reminder] push falhou", {
        organization_id: tarefa.organization_id,
        task_id: tarefa.id,
        error: err instanceof Error ? err.message : String(err),
        requestId,
      });
    }

        // WHATSAPP: optional channel, and the order of channels is the order of cost.
    const pref = preferencias.get(responsavel) ?? lerPreferenciaDeLembrete(undefined);
    if (pref.whatsapp) {
            // THIS RUN'S DESTINATION IS A PHONE NUMBER (#3358) — the number the person
            // provided, matched below against `contacts.phone_number`.
      const canalId = await sessaoProntaParaEnvio(admin, tarefa.organization_id, { preferirTelefone: true });
      const telefone = pref.whatsapp_numero ?? null;
      let contatoId: string | null = null;
            // The UI stores digits only (`5511999990000`), while `contacts.phone_number`
            // stores E.164 with `+` (CHECK `contacts_phone_e164_format`):
      const variantes = telefone ? phoneLookupVariants(telefone) : [];
      if (canalId && variantes.length > 0) {
                // The number belongs to the person who opted in, and the contact must belong to the SAME
                // organization — the appointment reminder's boundary, in practice:
        const { data } = await admin
          .from("contacts")
          .select("id")
          .eq("organization_id", tarefa.organization_id)
          .in("phone_number", variantes)
          .is("is_merged_into", null)
          .limit(1)
          .maybeSingle();
        contatoId = (data as { id: string } | null)?.id ?? null;
                // If no primary contact has that number, a record where it is an EXTRA gets the reminder.
                // A read failure doesn't fail the whole run; treat it as "no contact."
        if (!contatoId) {
          const donos = await contatosDonosDosExtras(admin, tarefa.organization_id, variantes).catch(
            () => new Map<string, string>(),
          );
          contatoId = [...donos.values()][0] ?? null;
        }
      }

      const decisao = decidirWhatsappDoLembrete({
        pref,
        temCanal: Boolean(canalId),
        temTelefone: Boolean(telefone),
        temContato: Boolean(contatoId),
      });

      if (!decisao.enviar) {
                // Skipping is never silent — same rule as `agenda-reminder`.
        pular(`whatsapp_${decisao.motivo}`);
      } else if (canalId && contatoId) {
        try {
          await espacarEnvio(canalId);
          const conversaId = await ensureConversation(admin, tarefa.organization_id, contatoId, canalId);
          await sendMessageHandler(
            admin,
            {
              organization_id: tarefa.organization_id,
              actor: { type: "webhook_source", id: tarefa.id },
              requestId: `task-reminder:${tarefa.id}`,
            },
            { conversation_id: conversaId, type: "text", body: texto.corpo } as Parameters<
              typeof sendMessageHandler
            >[2],
          );
        } catch (err) {
                    // The organization stopped between the read and send: this isn't an error, it's
                    // suspension (the outbound gate throws `OrgNaoOperanteError`).
          if (err instanceof OrgNaoOperanteError) {
            pular("org_nao_operante");
            continue;
          }
          logger.error("[task-reminder] WhatsApp falhou", {
            organization_id: tarefa.organization_id,
            task_id: tarefa.id,
            error: err instanceof Error ? err.message : String(err),
            requestId,
          });
          pular("whatsapp_falhou");
        }
      }
    }

    avisadas += 1;
  }

  return { examinadas: linhas.length, avisadas, pulados };
}

/** WHAT RUNS AFTER THE IDLE-FLOOR GATE (#3773), in file order. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "let resultado",
  "try",
  "if (resultado.avisadas > 0)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

    // IDLE FLOOR (#3731): without a task with a deadline in the window, there's no reminder to decide.
  if (await recursoOcioso("lembrete_de_tarefa")) return ok({ pulado: "recurso_ocioso" }, { requestId });

  let resultado: Rodada;
  try {
    resultado = await rodar(createAdminClient(), requestId);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger.error("[task-reminder] falhou", { error: detail, requestId });
    return fail("internal_error", "Failed to check task reminders.", 500, { requestId });
  }

    // A run that notified nobody is NOT a mutation, so it isn't audited — the rule is in
    // CLAUDE.md §Audit log (`cron-audita-so-quando-ha-efeito` scans this route …
  if (resultado.avisadas > 0) {
    void audit({
      action: "task.reminder_batch",
      organizationId: null,
      bypassedRls: true,
      metadata: resultado as unknown as Record<string, unknown>,
      requestId,
    });
  }
  return ok(resultado, { requestId });
}

export async function GET(req: NextRequest): Promise<Response> {
  return handle(req);
}
export async function POST(req: NextRequest): Promise<Response> {
  return handle(req);
}
