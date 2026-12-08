import { type Context, assertNoError } from "../semear-demonstracao";

const typeId = (n: number) => `be7a1100-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ADDRESS = "Rua das Acácias, 120 — 3º andar";

const SLUG_CREATED_IN_LESSON = "retorno-de-fisioterapia";
export const LESSON_CLOSED_DAY = "2027-09-07";

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;

  const TYPES = [
    {
      n: 1, name: "Limpeza dental", slug: "limpeza-dental", category: "procedimento", duration_minutes: 40,
      default_owner_user_id: person.carlos, location_kind: "in_person", location_details: `${ADDRESS}, consultório 4`,
      default_price_cents: 18000, reminder_enabled: true, reminder_minutes_before: 1440, reminder_extra_offsets_minutes: [120],
      reminder_body: "Oi {{nome}}! Amanhã às {{hora}} é a sua limpeza dental na Clínica Bem Viver. Qualquer imprevisto, é só responder aqui.",
      is_active: true,
    },
    {
      n: 2, name: "Avaliação odontológica", slug: "avaliacao-odontologica", category: "consulta", duration_minutes: 30,
      default_owner_user_id: null, location_kind: "in_person", location_details: `${ADDRESS}, consultório 4`,
      default_price_cents: null, reminder_enabled: false, reminder_minutes_before: 1440, reminder_extra_offsets_minutes: [],
      reminder_body: null, is_active: true,
    },
    {
      n: 3, name: "Pilates em grupo", slug: "pilates-em-grupo", category: "procedimento", duration_minutes: 50,
      default_owner_user_id: person.ana, location_kind: "in_person", location_details: `${ADDRESS}, sala de pilates`,
      default_price_cents: 9000, reminder_enabled: false, reminder_minutes_before: 1440, reminder_extra_offsets_minutes: [],
      reminder_body: null, is_active: true,
    },
    {
      n: 4, name: "Orientação nutricional por vídeo", slug: "orientacao-nutricional-por-video", category: "consulta", duration_minutes: 30,
      default_owner_user_id: person.helena, location_kind: "video_link", location_details: null,
      default_price_cents: 15000, reminder_enabled: false, reminder_minutes_before: 1440, reminder_extra_offsets_minutes: [],
      reminder_body: null, is_active: true,
    },
    {
      n: 5, name: "Drenagem linfática", slug: "drenagem-linfatica", category: "procedimento", duration_minutes: 60,
      default_owner_user_id: person.ana, location_kind: "in_person", location_details: `${ADDRESS}, sala 2`,
      default_price_cents: 16000, reminder_enabled: false, reminder_minutes_before: 1440, reminder_extra_offsets_minutes: [],
      reminder_body: null, is_active: false,
    },
  ];
  await clearLessonTypes(c);

  assertNoError(await db.from("calendar_event_types").insert(TYPES.map(({ n, ...t }) => ({
    id: typeId(n), organization_id: org, ...t, requires_confirmation: false, position: 200 + n,
  }))), "tipos de agendamento");
}

export async function clearLessonTypes(c: Context) {
  const { db, org, pessoa: person } = c;
  const ids = [1, 2, 3, 4, 5].map(typeId);

  assertNoError(await db.from("calendar_event_types").delete().eq("organization_id", org).eq("slug", SLUG_CREATED_IN_LESSON), "limpar tipo criado na lição");
  assertNoError(await db.from("calendar_service_occurrences").delete().eq("organization_id", org).in("event_type_id", ids), "limpar ocorrências");
  assertNoError(await db.from("calendar_service_blocks").delete().eq("organization_id", org).in("event_type_id", ids), "limpar bloqueios de serviço");
  assertNoError(await db.from("calendar_event_types").delete().eq("organization_id", org).in("id", ids), "limpar tipos");
  assertNoError(await db.from("calendar_availability_exceptions").delete().eq("organization_id", org)
    .eq("user_id", person.helena).eq("exception_date", LESSON_CLOSED_DAY), "limpar dia fechado");
}
