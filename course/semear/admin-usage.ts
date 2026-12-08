import { type Context, requireValue, assertNoError } from "../semear-demonstracao";

const ORG = {
  nutri: "a8000000-0000-4000-8000-000000000001",
  fisio: "a8000000-0000-4000-8000-000000000002",
  odonto: "a8000000-0000-4000-8000-000000000003",
};
const MIN = 60_000;
const DAY = 1_440 * MIN;
const now = Date.now();

type Profile = {
  org: string;
  desde: number;
  porDia: number;
  conversaACada: number;
  ia: number;
  falas: string[];
  pacientes: string[];
};

const PROFILES: Profile[] = [
  {
    org: ORG.nutri, desde: 88, porDia: 4, conversaACada: 4, ia: 0.5,
    falas: [
      "Oi! Queria marcar uma consulta com a nutricionista.",
      "Claro! Temos horário na terça às 9h ou na quinta às 14h. Qual prefere?",
      "Posso levar meus exames de sangue na primeira consulta?",
      "Pode sim, e ajuda bastante a montar o seu plano alimentar.",
      "Vocês fazem bioimpedância?",
      "Fazemos, e ela já está incluída na primeira consulta.",
    ],
    pacientes: ["Larissa Fontes", "Thiago Barreto", "Vanessa Prates", "Rodrigo Sales", "Aline Coutinho", "Márcio Peixoto", "Priscila Duarte", "Henrique Lobo"],
  },
  {
    org: ORG.fisio, desde: 40, porDia: 6, conversaACada: 3, ia: 0.45,
    falas: [
      "Bom dia, a sessão de RPG de amanhã está confirmada?",
      "Confirmada, às 8h com a Dra. Carla. Até amanhã!",
      "Preciso do relatório de evolução para o convênio.",
      "Vou pedir para a fisioterapeuta preparar e te aviso quando estiver pronto.",
      "Qual o valor do pacote de 10 sessões?",
      "O pacote de 10 sessões sai por R$ 900,00 e pode ser parcelado.",
    ],
    pacientes: ["Silvia Moura", "Rogério Bastos", "Débora Antunes", "Fábio Quintana", "Joana Pires", "Caio Albuquerque"],
  },
  {
    org: ORG.odonto, desde: 75, porDia: 2, conversaACada: 5, ia: 0,
    falas: [
      "Oi, queria agendar uma limpeza para sábado.",
      "Temos sábado às 10h com o Dr. Ricardo. Posso confirmar?",
      "Vocês aceitam o convênio OdontoPrev?",
      "Aceitamos sim! Traga a carteirinha no dia.",
    ],
    pacientes: ["Renata Albuquerque", "Marcos Tavares", "Patrícia Lemos", "Gustavo Prado", "Luana Reis"],
  },
];

function messagesInDay(p: Profile, d: number) {
  const day = new Date(now - d * DAY).getUTCDay();
  const base = day === 0 || day === 6 ? Math.ceil(p.porDia / 2) : p.porDia;
  return base + ((d * 7 + p.porDia) % 3);
}

export async function seed(c: Context) {
  const primary = requireValue(await c.db.from("organizations").select("created_at").eq("id", c.org).single(), "criação da org principal") as { created_at: string };
  const after = (min: number) => new Date(Math.min(new Date(primary.created_at).getTime() + min * MIN, now - (10 - min) * 1000)).toISOString();

  assertNoError(await c.db.from("organizations").delete().in("id", Object.values(ORG)), "apagar empresas de exemplo");
  assertNoError(
    await c.db.from("organizations").insert([
      { id: ORG.nutri, slug: "nutrivida-consultorio", display_name: "NutriVida Consultório", legal_name: "NutriVida Consultório de Nutrição Ltda", created_at: after(1) },
      { id: ORG.fisio, slug: "fisiomove-reabilitacao", display_name: "FisioMove Reabilitação", legal_name: "FisioMove Fisioterapia e Reabilitação Ltda", created_at: after(2) },
      { id: ORG.odonto, slug: "odontovita", display_name: "OdontoVita", legal_name: "OdontoVita Clínica Odontológica Ltda", created_at: after(3) },
    ].map((o) => ({ ...o, status: "active", onboarded_at: o.created_at }))),
    "empresas de exemplo",
  );

  const numbers = requireValue(
    await c.db.from("channel_sessions").insert([
      { organization_id: ORG.nutri, waha_session_name: "nutrivida-recepcao", phone_number: "+551130461100", display_name: "Recepção NutriVida" },
      { organization_id: ORG.fisio, waha_session_name: "fisiomove-agenda", phone_number: "+551130462200", display_name: "Agenda FisioMove" },
      { organization_id: ORG.odonto, waha_session_name: "odontovita-central", phone_number: "+551130463300", display_name: "Central OdontoVita" },
    ].map((n) => ({ ...n, provider: "waha", webhook_secret_encrypted: "\\x00", status: "WORKING" }))).select("id, organization_id"),
    "números das empresas de exemplo",
  ) as Array<{ id: string; organization_id: string }>;
  const numberOf = (org: string) => numbers.find((n) => n.organization_id === org)!.id;

  const agentOf: Record<string, string> = {};
  for (const [org, name, prompt] of [
    [ORG.nutri, "Luna — Nutrição virtual", "Você é a Luna, atendente virtual do NutriVida Consultório."],
    [ORG.fisio, "Téo — Agenda da Fisio", "Você é o Téo, que cuida da agenda da FisioMove Reabilitação."],
  ] as const) {
    const agent = requireValue(
      await c.db.from("ai_agents").insert({ organization_id: org, name: name, system_prompt: prompt, is_default: true, is_active: true }).select("id").single(),
      `agente ${name}`,
    ) as { id: string };
    const version = requireValue(
      await c.db.from("ai_agent_versions").insert({
        organization_id: org, agent_id: agent.id, version_number: 1, system_prompt: prompt, provider: "anthropic", model: "claude-sonnet-4-6",
        credential_id: null, channel_session_id: numberOf(org), status: "published", published_at: after(4),
      }).select("id").single(),
      `versão de ${name}`,
    ) as { id: string };
    assertNoError(await c.db.from("ai_agents").update({ published_version_id: version.id }).eq("id", agent.id), `publicar ${name}`);
    agentOf[org] = agent.id;
  }

  for (const [i, p] of PROFILES.entries()) {
    const starts: number[] = [];
    for (let d = p.desde; d >= 0; d -= p.conversaACada) starts.push(d);
    const contacts = starts.map((_, k) => ({
      id: `a8${i + 1}00000-0000-4000-8000-${String(k + 1).padStart(12, "0")}`,
      organization_id: p.org,
      name: k < p.pacientes.length ? p.pacientes[k]! : `${p.pacientes[k % p.pacientes.length]!.split(" ")[0]} ${["Ramos", "Freitas", "Siqueira", "Monteiro", "Brandão"][k % 5]}`,
      phone_number: `+55119766${i + 1}${String(k + 1).padStart(4, "0")}`,
    }));
    assertNoError(await c.db.from("contacts").insert(contacts), `pacientes da empresa ${i + 1}`);
    const conversations = requireValue(
      await c.db.from("conversations").insert(starts.map((d, k) => ({
        organization_id: p.org, contact_id: contacts[k]!.id, channel_session_id: numberOf(p.org), status: "closed",
        created_at: new Date(now - d * DAY - 9 * 60 * MIN).toISOString(),
      }))).select("id, contact_id"),
      `conversas da empresa ${i + 1}`,
    ) as Array<{ id: string; contact_id: string }>;

    const messages: Record<string, unknown>[] = [];
    const calls: Record<string, unknown>[] = [];
    let accumulatedAi = 0;
    for (let d = p.desde; d >= 0; d--) {
      const conversation = conversations[starts.filter((start) => start >= d).length - 1]!;
      const n = messagesInDay(p, d);
      for (let j = 0; j < n; j++) {
        const at = new Date(now - d * DAY - (30 + j * 23) * MIN).toISOString();
        const received = j % 2 === 0;
        messages.push({
          organization_id: p.org, conversation_id: conversation.id, channel_session_id: numberOf(p.org), contact_id: conversation.contact_id,
          type: "text", body: p.falas[j % p.falas.length], direction: received ? "inbound" : "outbound",
          status: received ? "received" : "read", sent_via: received ? "external_device" : p.ia > 0 ? "ai" : "user",
          sent_at: at, created_at: at,
          metadata: { historico_importado: "true", ...(!received && p.ia > 0 ? { ai_generated: true } : {}) },
        });
        accumulatedAi += p.ia;
        if (accumulatedAi >= 1) {
          accumulatedAi -= 1;
          const entry = 6_200 + ((d * 131 + j * 977) % 2_600);
          const output = 260 + ((d * 37 + j * 53) % 190);
          calls.push({
            organization_id: p.org, agent_id: agentOf[p.org], contact_id: conversation.contact_id, purpose: "agent_turn",
            provider: "anthropic", model: "claude-sonnet-4-6", input_tokens: entry, output_tokens: output,
            cost_cents: Number((entry * 0.0003 + output * 0.0015).toFixed(4)),
            latency_ms: 2_400, status: "ok", created_at: at,
          });
        }
      }
    }
    assertNoError(await c.db.from("messages").insert(messages), `mensagens da empresa ${i + 1}`);
    if (calls.length) assertNoError(await c.db.from("llm_calls").insert(calls), `chamadas de IA da empresa ${i + 1}`);
  }
}
