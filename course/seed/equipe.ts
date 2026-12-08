import { type Context, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";

const invitationId = (n: number) => `be400000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MARCOS = { email: "marcos.teixeira@clinicabemviver.com.br", nome: "Marcos Teixeira" };
const SP = "America/Sao_Paulo";
const DAY = 24 * 60;
const fromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;

  const useful = (start: string, end: string) => [1, 2, 3, 4, 5].map((dow) => ({ dow, start: start, end: end }));
  const AVAILABILITY = [
    { user_id: person.helena, is_available: true, capacity: 8, schedule: { timezone: SP, windows: [] }, last_heartbeat_at: new Date().toISOString() },
    { user_id: person.ana, is_available: true, capacity: 5, schedule: { timezone: SP, windows: useful("08:00", "18:00") }, last_heartbeat_at: timeAgo(95) },
    { user_id: person.carlos, is_available: false, capacity: 4, schedule: { timezone: SP, windows: [] }, last_heartbeat_at: null },
  ];
  assertNoError(await db.from("attendant_availability").upsert(
    AVAILABILITY.map((d) => ({ ...d, organization_id: org, updated_at: new Date().toISOString() })),
    { onConflict: "organization_id,user_id" },
  ), "disponibilidade");

  const r = await db.auth.admin.listUsers({ perPage: 1000 });
  if (r.error) throw new Error(`listUsers: ${r.error.message}`);
  let marcos = r.data.users.find((u) => u.email === MARCOS.email)?.id;
  if (!marcos) {
    const newValue = await db.auth.admin.createUser({
      email: MARCOS.email, password: crypto.randomUUID(), email_confirm: true, user_metadata: { full_name: MARCOS.nome },
    });
    if (newValue.error || !newValue.data.user) throw new Error(`createUser Marcos: ${newValue.error?.message ?? "sem usuário"}`);
    marcos = newValue.data.user.id;
  }
  assertNoError(await db.from("user_organizations").upsert({
    user_id: marcos, organization_id: org, role: "agent", invited_by: person.helena,
    invited_at: timeAgo(120 * DAY), accepted_at: timeAgo(119 * DAY), revoked_at: timeAgo(12 * DAY),
  }, { onConflict: "user_id,organization_id" }), "vínculo do Marcos");
  assertNoError(await db.from("attendant_availability").delete().eq("organization_id", org).eq("user_id", marcos), "disponibilidade do Marcos");

  const INVITATIONS = [
    { n: 1, email: "joana.martins@clinicabemviver.com.br", role: "agent", email_dispatched: false, created_at: timeAgo(3 * 60), last_sent_at: timeAgo(3 * 60), resend_count: 0, expires_at: fromNow(21 * 60) },
    { n: 2, email: "paulo.andrade@clinicabemviver.com.br", role: "manager", email_dispatched: true, created_at: timeAgo(2 * DAY), last_sent_at: timeAgo(5 * 60), resend_count: 1, expires_at: fromNow(19 * 60) },
    { n: 3, email: "livia.nutricao@gmail.com", role: "agent", email_dispatched: true, created_at: timeAgo(4 * DAY), last_sent_at: timeAgo(4 * DAY), resend_count: 0, expires_at: timeAgo(3 * DAY) },
    { n: 4, email: "ana@clinicabemviver.com.br", role: "agent", email_dispatched: true, created_at: timeAgo(40 * DAY), last_sent_at: timeAgo(40 * DAY), resend_count: 0, expires_at: timeAgo(39 * DAY), accepted_at: timeAgo(40 * DAY - 120), accepted_by: person.ana },
  ];
  const ids = INVITATIONS.map((v) => invitationId(v.n));
  assertNoError(await db.from("team_invites").delete().eq("organization_id", org).in("id", ids), "limpar convites");
  assertNoError(await db.from("team_invites").delete().eq("organization_id", org).in("email", INVITATIONS.map((v) => v.email)), "limpar convites do mesmo e-mail");
  requireValue(await db.from("team_invites").insert(INVITATIONS.map(({ n, ...v }) => ({
    ...v, id: invitationId(n), organization_id: org, invited_by: person.helena, inviter_name: "Helena Prado",
  }))).select("id"), "convites");
}
