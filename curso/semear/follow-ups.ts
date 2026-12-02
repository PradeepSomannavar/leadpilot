import { MODELOS_DE_FOLLOWUP } from "../../lib/followup/modelos";
import { type Contexto, contatoId, conversaId, exigir, ha, semErro } from "../semear-demonstracao";

const flowId = (n: number) => `be300000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const enrollmentId = (n: number) => `be320000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const promiseId = (n: number) => `be330000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DAY = 24 * 60;
const fromNow = (minutes: number) => ha(-minutes);

function template(id: string) {
  const m = MODELOS_DE_FOLLOWUP.find((x) => x.id === id);
  if (!m) throw new Error(`modelo ${id} não existe no catálogo`);
  return m;
}

type Event = { em: string; no: string | null; tipo: string; payload?: Record<string, unknown> };
type Enrollment = {
  n: number;
  status: "waiting_reply" | "paused_handoff" | "paused_manual" | "cancelled";
  no: string;
  proximo: string | null;
  inicio: string;
  passos: number;
  desfecho?: "replied";
  fim?: string;
  eventos: Event[];
};

const firstTouch = (at: string): Event[] => [
  { em: at, no: "inicio", tipo: "node_advanced", payload: { next_node_id: "msg-1" } },
  { em: at, no: "msg-1", tipo: "action_sent" },
  { em: at, no: "msg-1", tipo: "node_advanced", payload: { next_node_id: "resposta-1" } },
];

export async function semear(c: Contexto) {
  const { db, org } = c;

  const names = MODELOS_DE_FOLLOWUP.map((m) => m.nome);
  semErro(await db.from("followup_flow_pointers").delete().eq("organization_id", org).in("id", [1, 2, 3].map(flowId)), "limpar fluxos");
  semErro(await db.from("followup_flow_pointers").delete().eq("organization_id", org).in("name", names), "limpar fluxos por nome");
  for (const name of names) {
    semErro(await db.from("followup_flow_pointers").delete().eq("organization_id", org).like("name", `${name} (cópia%`), "limpar cópias");
  }

  const FLOWS = [
    { n: 1, modelo: "clinica-consulta-retomada", publicar: true, desativar: false, atualizado: ha(70) },
    { n: 2, modelo: "clinica-falta-remarcar", publicar: false, desativar: false, atualizado: ha(DAY + 200) },
    { n: 3, modelo: "clinica-cirurgia-decisao", publicar: true, desativar: true, atualizado: ha(12 * DAY) },
  ] as const;
  const versionOf: Record<number, string> = {};
  for (const f of FLOWS) {
    const m = template(f.modelo);
    semErro(await db.from("followup_flow_pointers").insert({
      id: flowId(f.n), organization_id: org, name: m.nome, draft_graph: m.grafo,
      trigger_config: m.gatilho({ stageId: c.funil.etapas[3] }), handoff_policy: m.handoffPolicy,
    }), `fluxo ${m.nome}`);
    if (f.publicar) {
      versionOf[f.n] = exigir(await db.rpc("fn_publish_followup_flow_version", {
        p_org: org, p_pointer: flowId(f.n), p_graph: m.grafo, p_created_by: c.pessoa.helena,
      }), `publicar ${m.nome}`) as string;
    }
    semErro(await db.from("followup_flow_pointers").update({
      ...(f.desativar ? { status: "disabled" } : {}), updated_at: f.atualizado,
    }).eq("id", flowId(f.n)), `estado de ${m.nome}`);
  }

  const ENROLLMENTS: Enrollment[] = [
    {
      n: 9, status: "waiting_reply", no: "resposta-2", proximo: fromNow(DAY + 5 * 60), inicio: ha(5 * DAY), passos: 7,
      eventos: [
        ...firstTouch(ha(5 * DAY)),
        { em: ha(3 * DAY), no: "resposta-1", tipo: "node_advanced", payload: { next_node_id: "espera-2", class: "no_reply" } },
        { em: ha(3 * DAY), no: "espera-2", tipo: "wait_started", payload: { next_eval_at: ha(DAY) } },
        { em: ha(DAY), no: "espera-2", tipo: "node_advanced", payload: { next_node_id: "msg-2" } },
        { em: ha(DAY), no: "msg-2", tipo: "action_sent" },
        { em: ha(DAY), no: "msg-2", tipo: "node_advanced", payload: { next_node_id: "resposta-2" } },
      ],
    },
    {
      n: 6, status: "paused_handoff", no: "resposta-1", proximo: null, inicio: ha(DAY + 300), passos: 2,
      eventos: [...firstTouch(ha(DAY + 300)), { em: ha(190), no: "resposta-1", tipo: "handoff_paused" }],
    },
    {
      n: 7, status: "paused_manual", no: "resposta-1", proximo: null, inicio: ha(DAY + 120), passos: 2,
      eventos: [
        ...firstTouch(ha(DAY + 120)),
        { em: ha(45), no: "resposta-1", tipo: "paused_manual", payload: { actor_user_id: c.pessoa.helena } },
      ],
    },
    {
      n: 12, status: "cancelled", no: "resposta-1", proximo: null, inicio: ha(3 * DAY), passos: 2, desfecho: "replied", fim: ha(2 * DAY + 600),
      eventos: [...firstTouch(ha(3 * DAY)), { em: ha(2 * DAY + 600), no: "resposta-1", tipo: "reactivity_replied" }],
    },
  ];
  for (const i of ENROLLMENTS) {
    semErro(await db.from("followup_enrollments").insert({
      id: enrollmentId(i.n), organization_id: org, pointer_id: flowId(1), version_id: versionOf[1], agent_id: c.agenteId,
      contact_id: contatoId(i.n), conversation_id: conversaId(i.n), current_node_id: i.no, status: i.status,
      next_eval_at: i.proximo, steps_taken: i.passos, started_at: i.inicio, updated_at: i.fim ?? i.eventos.at(-1)!.em,
      ...(i.desfecho ? { outcome: i.desfecho, completed_at: i.fim } : {}),
    }), `inscrição do contato ${i.n}`);
    semErro(await db.from("followup_enrollment_events").insert(i.eventos.map((e, k) => ({
      organization_id: org, enrollment_id: enrollmentId(i.n), node_id: e.no, event_type: e.tipo, payload: e.payload ?? {},
      created_at: new Date(Date.parse(e.em) + k * 1000).toISOString(),
    }))), `eventos da inscrição ${i.n}`);
  }

  const tomorrow9am = (() => {
    const sp = new Date(Date.now() - 3 * 3600_000);
    return new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate() + 1, 9 + 3, 0)).toISOString();
  })();
  semErro(await db.from("cron_jobs").insert({
    id: promiseId(4), organization_id: org, contact_id: contatoId(4), kind: "at", job_kind: "followup_turn", next_run_at: tomorrow9am,
    payload: {
      reason: "Pedro vai confirmar com o banco se consegue pagar por Pix",
      promise: "Amanhã cedo eu te chamo para confirmar a forma de pagamento e o horário da consulta.",
      promised_at: tomorrow9am, conversation_id: conversaId(4),
    },
  }), "promessa do Pedro");
}
