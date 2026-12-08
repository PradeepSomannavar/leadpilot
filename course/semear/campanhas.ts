import { createHash } from "node:crypto";

import { type Context, contactId, timeAgo, assertNoError } from "../semear-demonstracao";
import { demoText as demo } from "../espanhol-demonstracao";

const campaignId = (n: number) => `d1020000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const recipientId = (n: number) => `d1020100-0000-4000-8000-${String(n).padStart(12, "0")}`;
const deletionId = (n: number) => `d1020200-0000-4000-8000-${String(n).padStart(12, "0")}`;
const textId = (n: number) => `d1020300-0000-4000-8000-${String(n).padStart(12, "0")}`;

const TIME = 60;
const DAY = 24 * TIME;

const phoneHash = (phone: string) =>
  createHash("sha256").update(`+${phone.replace(/\D/g, "")}`, "utf8").digest("hex");

const EMPTY_FILTER = {
  com_todas_tags: [] as string[],
  com_alguma_tag: [] as string[],
  sem_tags: [] as string[],
  funis: [] as string[],
  etapas: [] as string[],
  responsaveis: [] as string[],
  situacoes_do_negocio: [] as string[],
  sem_interacao_ha_dias: null,
  com_interacao_ha_dias: null,
  cadastrado_de: null,
  cadastrado_ate: null,
  origens: [] as string[],
  incluir_contatos: [] as string[],
  excluir_contatos: [] as string[],
  limite: 100,
};

const NAMES = {
  concluida: "Reativação de pacientes do pilates",
  enviando: "Avaliação nutricional de outubro",
  pausada: "Retorno da fisioterapia",
  cancelada: "Promoção de clareamento dental",
  rascunho: "Convite para a avaliação odontológica",
};

const CREATED_IN_LESSONS = [
  "Lembrete de retorno — pacientes de convênio",
];

type Recipient = {
  contato: number;
  telefone: string | null;
  status: "pending" | "sent" | "delivered" | "read" | "replied" | "failed" | "skipped";
  motivo?: "opt_out";
  saiu?: number;
};

export async function seed(c: Context) {
  const { db, org, pessoa: person, sessao: session } = c;

  const myIds = [1, 2, 3, 4, 5].map(campaignId);
  const created = [
    ...CREATED_IN_LESSONS.map((n) => demo(n)),
    ...Object.values(NAMES).map((n) => `${demo(n)} (cópia)`),
  ];
  assertNoError(await db.from("campaigns").delete().eq("organization_id", org).in("id", myIds), "limpar campanhas");
  assertNoError(await db.from("campaigns").delete().eq("organization_id", org).in("name", created), "limpar campanhas das lições");
  assertNoError(
    await db.from("campaign_suppressions").delete().eq("organization_id", org).in("id", [1, 2].map(deletionId)),
    "limpar lista de exclusão",
  );
  assertNoError(
    await db.from("campaign_templates").delete().eq("organization_id", org).in("id", [1].map(textId)),
    "limpar textos salvos",
  );

  const base = {
    organization_id: org,
    channel_session_id: session,
    base_legal: "consent",
    lia_ref: null as string | null,
    message_mode: "text",
    velocidade: "gradual",
    created_by: person.helena,
  };
  const unrestrictedPacing = {
    intervalo_segundos: null as number | null,
    janela_inicio_hora: null as number | null,
    janela_fim_hora: null as number | null,
    teto_diario: null as number | null,
    teto_horario: null as number | null,
  };

  const PREPARED_AT: Record<number, string> = {
    1: timeAgo(7 * DAY + TIME),
    2: timeAgo(4 * TIME),
    3: timeAgo(2 * DAY),
  };

  const CAMPAIGNS = [
    {
      ...base,
      ...unrestrictedPacing,
      id: campaignId(1),
      name: demo(NAMES.concluida),
      status: "completed",
      message_body: demo(
        "{{saudacao}}, {{primeiro_nome}}! Sentimos sua falta nas aulas de pilates da Clínica Bem Viver. Abrimos turmas novas de manhã e à noite. Quer que a gente reserve uma aula experimental para você?",
      ),
      audience_filter: { ...EMPTY_FILTER, sem_tags: ["convenio"] },
      created_at: timeAgo(8 * DAY),
      prepared_at: PREPARED_AT[1],
      started_at: timeAgo(7 * DAY),
      completed_at: timeAgo(6 * DAY + 20 * TIME),
      snapshot_total: 6,
      snapshot_eligible: 5,
      snapshot_excluded: 1,
    },
    {
      ...base,
      id: campaignId(2),
      name: demo(NAMES.enviando),
      status: "running",
      message_body: demo(
        "{{saudacao}}, {{primeiro_nome}}! Em outubro a avaliação nutricional da Clínica Bem Viver está com 20% de desconto. Quer que eu veja um horário com a nutricionista para você?",
      ),
      audience_filter: { ...EMPTY_FILTER, com_alguma_tag: ["primeira-consulta", "retorno"], incluir_contatos: [contactId(4), contactId(11)] },
      intervalo_segundos: 120,
      janela_inicio_hora: 8,
      janela_fim_hora: 19,
      teto_diario: 40,
      teto_horario: null,
      created_at: timeAgo(DAY + 2 * TIME),
      prepared_at: PREPARED_AT[2],
      started_at: timeAgo(3 * TIME),
      snapshot_total: 4,
      snapshot_eligible: 3,
      snapshot_excluded: 1,
    },
    {
      ...base,
      ...unrestrictedPacing,
      id: campaignId(3),
      name: demo(NAMES.pausada),
      status: "paused",
      message_body: demo(
        "{{saudacao}}, {{primeiro_nome}}! Já faz um tempo desde a sua última sessão de fisioterapia. Que tal marcar um retorno para ver como está a recuperação?",
      ),
      audience_filter: { ...EMPTY_FILTER, incluir_contatos: [contactId(2), contactId(6)] },
      created_at: timeAgo(2 * DAY + 3 * TIME),
      prepared_at: PREPARED_AT[3],
      started_at: timeAgo(DAY + 22 * TIME),
      paused_at: timeAgo(DAY + 20 * TIME),
      snapshot_total: 2,
      snapshot_eligible: 2,
      snapshot_excluded: 0,
    },
    {
      ...base,
      ...unrestrictedPacing,
      id: campaignId(4),
      name: demo(NAMES.cancelada),
      status: "cancelled",
      message_body: demo(
        "{{saudacao}}, {{primeiro_nome}}! Neste mês o clareamento dental está com condição especial na Clínica Bem Viver. Quer saber como funciona?",
      ),
      audience_filter: { ...EMPTY_FILTER, com_alguma_tag: ["particular"] },
      created_at: timeAgo(5 * DAY),
      cancelled_at: timeAgo(4 * DAY + 6 * TIME),
      snapshot_total: 0,
      snapshot_eligible: 0,
      snapshot_excluded: 0,
    },
    {
      ...base,
      ...unrestrictedPacing,
      id: campaignId(5),
      name: demo(NAMES.rascunho),
      status: "draft",
      base_legal: "legitimate_interest",
      lia_ref: "LIA-2026-02",
      message_body: demo(
        "{{saudacao}}, {{primeiro_nome}}! A Clínica Bem Viver agora tem dentista. A primeira avaliação odontológica é gratuita para quem já é paciente. Quer agendar a sua?",
      ),
      audience_filter: { ...EMPTY_FILTER, sem_tags: ["convenio"] },
      created_at: timeAgo(50),
      snapshot_total: 0,
      snapshot_eligible: 0,
      snapshot_excluded: 0,
    },
  ];
  assertNoError(await db.from("campaigns").insert(CAMPAIGNS), "campanhas");

  const RECIPIENTS: Record<number, Recipient[]> = {
    1: [
      { contato: 2, telefone: "+5511987650002", status: "replied", saiu: 7 * DAY - 5 },
      { contato: 6, telefone: "+5511987650006", status: "read", saiu: 7 * DAY - 10 },
      { contato: 7, telefone: "+5511987650007", status: "delivered", saiu: 7 * DAY - 15 },
      { contato: 9, telefone: "+5511987650009", status: "replied", saiu: 7 * DAY - 20 },
      { contato: 8, telefone: "+5511987650008", status: "failed" },
      { contato: 11, telefone: null, status: "skipped", motivo: "opt_out" },
    ],
    2: [
      { contato: 4, telefone: "+5511987650004", status: "replied", saiu: 170 },
      { contato: 1, telefone: "+5511987650001", status: "read", saiu: 160 },
      { contato: 5, telefone: "+5511987650005", status: "pending" },
      { contato: 11, telefone: null, status: "skipped", motivo: "opt_out" },
    ],
    3: [
      { contato: 2, telefone: "+5511987650002", status: "delivered", saiu: DAY + 21 * TIME },
      { contato: 6, telefone: "+5511987650006", status: "pending" },
    ],
  };

  const in30Days = new Date(Date.now() + 30 * DAY * 60_000).toISOString();
  const rows = Object.entries(RECIPIENTS).flatMap(([n, list]) =>
    list.map((d, i) => {
      const left = d.saiu;
      const passed = (min: number) => (left === undefined ? null : timeAgo(left - min));
      const arrived = ["delivered", "read", "replied"].includes(d.status);
      const read = ["read", "replied"].includes(d.status);
      return {
        id: recipientId(Number(n) * 100 + i + 1),
        organization_id: org,
        campaign_id: campaignId(Number(n)),
        contact_id: contactId(d.contato),
        recipient_address: d.telefone,
        status: d.status,
        eligibility_status: d.motivo ? "excluded" : "eligible",
        exclusion_reason: d.motivo ?? null,
        variables: {},
        rendered_body: null,
        sent_at: passed(0),
        delivered_at: arrived ? passed(1) : null,
        read_at: read ? passed(25) : null,
        replied_at: d.status === "replied" ? passed(40) : null,
        attempt_count: d.status === "failed" ? 3 : left === undefined ? 0 : 1,
        last_attempt_at: d.status === "failed" ? timeAgo(7 * DAY - 30) : passed(0),
        next_attempt_at: d.status === "pending" ? in30Days : null,
        created_at: new Date(Date.parse(PREPARED_AT[Number(n)]!) + i * 1000).toISOString(),
      };
    }),
  );
  assertNoError(await db.from("campaign_recipients").insert(rows), "destinatários");

  assertNoError(
    await db.from("campaign_suppressions").insert([
      {
        id: deletionId(1),
        organization_id: org,
        contact_id: null,
        recipient_address_hash: phoneHash("+5511987650012"),
        address_tail: "0012",
        reason: demo("Prefere ser avisada por ligação"),
        source: "manual",
        created_by: person.helena,
        created_at: timeAgo(10 * DAY),
      },
      {
        id: deletionId(2),
        organization_id: org,
        contact_id: null,
        recipient_address_hash: phoneHash("+5511944417730"),
        address_tail: "7730",
        reason: demo("Laboratório parceiro"),
        source: "manual",
        created_by: person.helena,
        created_at: timeAgo(12 * DAY),
      },
    ]),
    "lista de exclusão",
  );
  assertNoError(
    await db.from("campaign_templates").insert({
      id: textId(1),
      organization_id: org,
      name: demo("Convite para aula experimental"),
      body: demo(
        "{{saudacao}}, {{primeiro_nome}}! Que tal conhecer o pilates da Clínica Bem Viver? A primeira aula é por nossa conta.",
      ),
      created_by: person.helena,
    }),
    "texto salvo",
  );
}
