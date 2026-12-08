import { type Context, assertNoError } from "../semear-demonstracao";
import { clearLessonTypes } from "./tipos-de-agendamento";

const typeId = (n: number) => `be310000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const appointmentId = (n: number) => `be300000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ADDRESS = "Rua das Acácias, 120 — 3º andar";

function inWeek(day: number, h: number, m: number) {
  const sp = new Date(Date.now() - 3 * 3_600_000);
  return new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate() - sp.getUTCDay() + day, h + 3, m));
}

type Who = "ana" | "carlos" | "helena";
type Intent = "realizado" | "faltou" | "pendente" | "cancelado" | "normal";
const WEEK: Array<[number, number, number, number, Who, number | null, string, Intent]> = [
  [-6, 8, 0, 50, "ana", 1, "Sessão de fisioterapia — Lucas Martins", "realizado"],
  [-6, 9, 0, 60, "carlos", 3, "Consulta odontológica — Pedro Henrique Lima", "realizado"],
  [-6, 14, 0, 50, "ana", 1, "Sessão de fisioterapia — Tereza Gomes", "normal"],
  [-5, 8, 30, 30, "ana", 2, "Avaliação postural — Camila Rocha", "faltou"],
  [-5, 10, 0, 60, "carlos", 3, "Consulta odontológica — Beatriz Nogueira", "normal"],
  [-4, 9, 0, 50, "ana", 1, "Sessão de fisioterapia — Lucas Martins", "realizado"],
  [-3, 10, 0, 50, "ana", 1, "Sessão de fisioterapia — Antônio Ferreira", "cancelado"],
  [-2, 16, 0, 60, "carlos", 3, "Consulta odontológica — Osvaldo Pires", "normal"],
  [3, 17, 0, 60, "helena", null, "Reunião de equipe — planejamento do mês", "normal"],
  [1, 8, 0, 50, "ana", 1, "Sessão de fisioterapia — Lucas Martins", "realizado"],
  [1, 9, 0, 60, "carlos", 3, "Consulta odontológica — Pedro Henrique Lima", "realizado"],
  [2, 8, 30, 30, "ana", 2, "Avaliação postural — Camila Rocha", "normal"],
  [2, 15, 0, 50, "ana", 1, "Sessão de fisioterapia — Roberto Almeida", "normal"],
  [3, 11, 0, 60, "carlos", 3, "Consulta odontológica — Juliana Castro", "normal"],
  [4, 8, 0, 50, "ana", 1, "Sessão de fisioterapia — Tereza Gomes", "normal"],
  [4, 14, 0, 60, "carlos", 3, "Consulta odontológica — Fernanda Oliveira", "normal"],
  [5, 9, 0, 50, "ana", 1, "Sessão de fisioterapia — Lucas Martins", "normal"],
  [5, 10, 0, 30, "ana", 2, "Avaliação postural — Mariana Souza", "normal"],
  [6, 8, 0, 50, "ana", 1, "Sessão de fisioterapia — Roberto Almeida", "normal"],
  [6, 10, 0, 50, "ana", 1, "Sessão de fisioterapia — Camila Rocha", "normal"],
  [8, 8, 0, 50, "ana", 1, "Sessão de fisioterapia — Roberto Almeida", "normal"],
  [8, 10, 0, 60, "carlos", 3, "Consulta odontológica — Beatriz Nogueira", "normal"],
  [9, 9, 0, 30, "ana", 2, "Avaliação postural — Juliana Castro", "pendente"],
  [10, 14, 0, 50, "ana", 1, "Sessão de fisioterapia — Camila Rocha", "normal"],
  [11, 11, 0, 60, "carlos", 3, "Consulta odontológica — Fernanda Oliveira", "normal"],
  [12, 9, 0, 50, "ana", 1, "Sessão de fisioterapia — Lucas Martins", "normal"],
];

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  await clearLessonTypes(c);

  const TYPES = [
    { n: 1, name: "Sessão de fisioterapia", slug: "sessao-de-fisioterapia", category: "procedimento", duration_minutes: 50, dono: person.ana, location_details: `${ADDRESS}, sala 2` },
    { n: 2, name: "Avaliação postural", slug: "avaliacao-postural", category: "consulta", duration_minutes: 30, dono: person.ana, location_details: `${ADDRESS}, sala 2` },
    { n: 3, name: "Consulta odontológica", slug: "consulta-odontologica", category: "consulta", duration_minutes: 60, dono: person.carlos, location_details: `${ADDRESS}, consultório 4` },
  ];
  assertNoError(await db.from("calendar_event_types").upsert(TYPES.map((t) => ({
    id: typeId(t.n), organization_id: org, name: t.name, slug: t.slug, category: t.category,
    duration_minutes: t.duration_minutes, default_owner_user_id: t.dono, location_kind: "in_person",
    location_details: t.location_details, is_active: true, position: 100 + t.n,
  })), { onConflict: "id" }), "tipos de atendimento");

  const morningAndAfternoon = (days: number[], afternoon: string) =>
    days.flatMap((dow) => [{ dow, start: "08:00", end: "12:00" }, { dow, start: "13:00", end: afternoon }]);
  const JOURNEY = [
    { user_id: person.ana, windows: [...morningAndAfternoon([1, 2, 3, 4, 5], "18:00"), { dow: 6, start: "08:00", end: "12:00" }] },
    { user_id: person.carlos, windows: morningAndAfternoon([1, 2, 3, 4, 5], "17:00") },
  ];
  for (const j of JOURNEY) {
    assertNoError(await db.from("attendant_availability").upsert({
      organization_id: org, user_id: j.user_id, schedule: { timezone: "America/Sao_Paulo", windows: j.windows },
    }, { onConflict: "organization_id,user_id" }), "jornada");
  }

  const ids = WEEK.map((_, i) => appointmentId(i + 1));
  assertNoError(await db.from("calendar_appointments").delete().eq("organization_id", org).in("id", ids), "limpar compromissos");
  const now = Date.now();
  assertNoError(await db.from("calendar_appointments").insert(WEEK.map(([day, h, m, dur, who, type, title, intent], i) => {
    const starts = inWeek(day, h, m);
    const passed = starts.getTime() < now;
    const status =
      intent === "cancelado" ? "cancelled"
      : intent === "pendente" ? "pending"
      : passed && intent === "realizado" ? "completed"
      : passed && intent === "faltou" ? "no_show"
      : "confirmed";
    const meeting = type === null;
    return {
      id: ids[i], organization_id: org, event_type_id: type ? typeId(type) : null, title: title,
      starts_at: starts.toISOString(), ends_at: new Date(starts.getTime() + dur * 60_000).toISOString(),
      time_zone: "America/Sao_Paulo", status, owner_user_id: person[who],
      location_kind: "in_person",
      location_details: meeting ? `${ADDRESS}, sala de reuniões` : who === "carlos" ? `${ADDRESS}, consultório 4` : `${ADDRESS}, sala 2`,
      description: meeting ? "Pauta: escala de dezembro, novos horários de sábado e retorno dos pacientes que faltaram." : null,
      notes: meeting ? "Trazer a lista de faltas da semana impressa." : null,
      ...(status === "cancelled" ? { cancelled_at: new Date(now - 26 * 3_600_000).toISOString(), cancellation_reason: "O paciente pediu para remarcar por telefone." } : {}),
      created_by_kind: "user", created_by_user_id: person.helena, source: "ui",
    };
  })), "compromissos");
}
