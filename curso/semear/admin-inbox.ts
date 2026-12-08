import { type Context, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";

const ORG = {
  sorriso: "ab100000-0000-4000-8000-000000000001",
  nutri: "ab100000-0000-4000-8000-000000000002",
};
const contact = (n: number) => `ab200000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const adminConversation = (n: number) => `ab300000-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Msg = { min: number; de: "cliente" | "ia"; texto: string };
const CONVERSATIONS: Array<{
  n: number; org: keyof typeof ORG; nome: string; telefone: string; email?: string;
  status: "open" | "ai_handling" | "closed"; naoLidas: number; msgs: Msg[];
}> = [
  {
    n: 1, org: "sorriso", nome: "Rafaela Duarte", telefone: "+5511976540101", email: "rafaela.duarte@gmail.com", status: "open", naoLidas: 2,
    msgs: [
      { min: 9, de: "cliente", texto: "Boa tarde! Fiz o clareamento ontem na unidade de Moema." },
      { min: 8, de: "ia", texto: "Oi, Rafaela! Espero que tenha gostado do resultado. Em que posso ajudar?" },
      { min: 3, de: "cliente", texto: "Estou com os dentes bem sensíveis hoje. Isso é normal?" },
      { min: 2, de: "cliente", texto: "Queria falar com a dentista, por favor." },
    ],
  },
  {
    n: 2, org: "nutri", nome: "Sandra Lopes", telefone: "+5511976540202", status: "ai_handling", naoLidas: 0,
    msgs: [
      { min: 21, de: "cliente", texto: "Posso trocar o lanche da tarde por iogurte natural com aveia?" },
      { min: 20, de: "ia", texto: "Pode sim, Sandra! Iogurte natural com 2 colheres de aveia é uma ótima troca para o seu plano." },
    ],
  },
  {
    n: 3, org: "sorriso", nome: "Marcos Teles", telefone: "+5511976540303", status: "open", naoLidas: 1,
    msgs: [{ min: 70, de: "cliente", texto: "Consigo um encaixe para limpeza no sábado de manhã?" }],
  },
  {
    n: 4, org: "nutri", nome: "Gustavo Ramos", telefone: "+5511976540404", status: "closed", naoLidas: 0,
    msgs: [
      { min: 26 * 60, de: "cliente", texto: "Recebi o cardápio novo, muito obrigado!" },
      { min: 26 * 60 - 2, de: "ia", texto: "Que bom, Gustavo! Qualquer dúvida, é só chamar por aqui." },
    ],
  },
];

export async function seed(c: Context) {
  assertNoError(await c.db.from("organizations").delete().in("id", Object.values(ORG)), "apagar empresas de exemplo");
  assertNoError(
    await c.db.from("organizations").insert([
      { id: ORG.sorriso, slug: "rede-sorriso-pleno", legal_name: "Rede Sorriso Pleno Odontologia Ltda", display_name: "Rede Sorriso Pleno" },
      { id: ORG.nutri, slug: "nutrivida-consultorio", legal_name: "NutriVida Consultório de Nutrição Ltda", display_name: "NutriVida Consultório" },
    ].map((o) => ({ ...o, status: "active", onboarded_at: timeAgo(60 * 24 * 40) }))),
    "empresas de exemplo",
  );

  const session: Record<keyof typeof ORG, string> = { sorriso: "", nutri: "" };
  for (const [key, name, sessionName, phone] of [
    ["sorriso", "Central Sorriso Pleno", "sorrisopleno-central", "+551130457700"],
    ["nutri", "NutriVida Atendimento", "nutrivida-atendimento", "+551130458800"],
  ] as const) {
    session[key] = (requireValue(
      await c.db.from("channel_sessions").insert({
        organization_id: ORG[key], provider: "waha", waha_session_name: sessionName, webhook_secret_encrypted: "\\x00",
        status: "WORKING", phone_number: phone, display_name: name,
      }).select("id").single(),
      `número ${name}`,
    ) as { id: string }).id;
  }

  for (const cv of CONVERSATIONS) {
    const org = ORG[cv.org], ses = session[cv.org], ct = contact(cv.n), id = adminConversation(cv.n);
    assertNoError(await c.db.from("contacts").insert({ id: ct, organization_id: org, name: cv.nome, phone_number: cv.telefone, email: cv.email ?? null }), `contato ${cv.nome}`);
    assertNoError(await c.db.from("conversations").insert({ id, organization_id: org, contact_id: ct, channel_session_id: ses, status: "open" }), `conversa ${cv.nome}`);
    for (const m of cv.msgs) {
      const at = timeAgo(m.min), received = m.de === "cliente";
      assertNoError(await c.db.from("messages").insert({
        organization_id: org, conversation_id: id, channel_session_id: ses, contact_id: ct,
        type: "text", body: m.texto, direction: received ? "inbound" : "outbound",
        status: received ? "received" : "read", sent_via: received ? "external_device" : "ai",
        sent_at: at, created_at: at, ...(received ? {} : { metadata: { ai_generated: true } }),
      }), `mensagem de ${cv.nome}`);
      assertNoError(await c.db.rpc("fn_mark_conversation_message", {
        p_conv: id, p_direction: received ? "inbound" : "outbound", p_preview: m.texto, p_at: at,
      }), `carimbo de ${cv.nome}`);
    }
    assertNoError(await c.db.from("conversations").update({ status: cv.status, unread_count_for_assignee: cv.naoLidas }).eq("id", id), `estado de ${cv.nome}`);
  }
}
