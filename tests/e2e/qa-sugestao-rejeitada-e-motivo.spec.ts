import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { expect, test, type Page } from "./helpers/test";

import { testSupabaseCredentials } from "../../scripts/lib/env-de-teste";
import { seedPlatformPlaybook } from "../../lib/agent-engine/agent/playbook-seed";

const credentials = testSupabaseCredentials();
const db = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});
const password = `Local-${randomUUID()}!`;
const orgs: string[] = [];
const users: string[] = [];

test.skip(
  process.env.INTERNAL_AGENT_RUN_STUB !== "true",
  "INTERNAL_AGENT_RUN_STUB ausente — a geração da sugestão chamaria um provedor de LLM real.",
);
test.describe.configure({ timeout: 240_000 });

async function insert(table: string, value: Record<string, unknown>): Promise<string> {
  const { data: date, error } = await db.from(table).insert(value).select("id").single();
  if (error) throw error;
  return date.id as string;
}

async function fixture(pool: pg.Pool) {
  expect(["127.0.0.1", "localhost"]).toContain(new URL(credentials.dbUrl).hostname);
  await seedPlatformPlaybook(pool);
  const email = `sugestao-ui-${randomUUID()}@invariant.test`;
  const created = await db.auth.admin.createUser({ email, password: password, email_confirm: true });
  if (created.error || !created.data.user) throw created.error;
  const user = created.data.user.id;
  users.push(user);
  const org = await insert("organizations", {
    slug: `sugestao-ui-${randomUUID()}`,
    display_name: "Sugestão local",
    legal_name: "Sugestão local",
    onboarded_at: new Date().toISOString(),
  });
  orgs.push(org);
  await insert("user_organizations", {
    organization_id: org,
    user_id: user,
    role: "admin",
    accepted_at: new Date().toISOString(),
  });
  const sessionName = randomUUID();
  const channel = await insert("channel_sessions", {
    organization_id: org,
    waha_session_name: sessionName,
    display_name: "Revisão local",
    status: "WORKING",
    webhook_secret_encrypted: "\\x00",
    metadata: { ai_gate: "allowlist" },
  });
  const knobs = await db.from("channel_knobs").insert({
    organization_id: org,
    channel_session_id: channel,
    throttle_ms: 0,
    jitter_max_ms: 0,
    window_start_hour: 0,
    window_end_hour: 24,
  });
  if (knobs.error) throw knobs.error;
  const contact = await insert("contacts", {
    organization_id: org,
    name: "Joana Revisão",
    display_name: "Joana Revisão",
    phone_number: "+15557654321",
    force_human: true,
  });
  const conversation = await insert("conversations", {
    organization_id: org,
    contact_id: contact,
    channel_session_id: channel,
    status: "open",
    assignee_kind: "user",
    assigned_to_user_id: user,
    bot_silenced_until: "infinity",
  });
  const agent = await insert("ai_agents", {
    organization_id: org,
    name: "Assistente para revisão",
    system_prompt: "Ajude com informações confirmadas.",
    operation_mode: "assisted",
  });
  const version = await insert("ai_agent_versions", {
    organization_id: org,
    agent_id: agent,
    version_number: 1,
    system_prompt: "Ajude com informações confirmadas.",
    provider: "anthropic",
    model: "claude-sonnet-4-6",
    channel_session_id: channel,
    status: "published",
  });
  const source = await insert("ai_knowledge_sources", {
    organization_id: org,
    agent_id: agent,
    source_type: "faq",
    name: "Support",
    status: "ready",
  });
  const knowledge = await insert("ai_knowledge_versions", {
    organization_id: org,
    agent_id: agent,
    version_number: 1,
    is_active: true,
  });
  const chunk = randomUUID();
  await pool.query(
    "insert into ai_chunks(id,organization_id,knowledge_source_id,kb_version_id,position,content,content_hash,token_count,embedding,metadata) values($1::uuid,$2,$3,$4,0,'Informações de atendimento disponíveis com confirmação humana.',$1::text,12,array_fill(0.1::real,array[1536])::vector,'{}')",
    [chunk, org, source, knowledge],
  );
  await pool.query(
    "update ai_agents set published_version_id=$1,active_kb_version_id=$2 where organization_id=$3 and id=$4",
    [version, knowledge, org, agent],
  );
  await pool.query(
    "update conversations set active_ai_agent_id=$1 where organization_id=$2 and id=$3",
    [agent, org, conversation],
  );
  const f = { org, user, email, channel, contact, conversation, agent, version };
  await entrada(f, "Quero informações do atendimento");
  return f;
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

async function entrada(
  f: Pick<Fixture, "org" | "contact" | "conversation" | "channel">,
  text: string,
) {
  const at = new Date().toISOString();
  await insert("messages", {
    organization_id: f.org,
    contact_id: f.contact,
    conversation_id: f.conversation,
    channel_session_id: f.channel,
    direction: "inbound",
    type: "text",
    status: "received",
    external_id: randomUUID(),
    body: text,
    sent_at: at,
  });
  const r = await db.rpc("fn_mark_conversation_message", {
    p_conv: f.conversation,
    p_direction: "inbound",
    p_preview: text,
    p_at: at,
  });
  if (r.error) throw r.error;
}

async function signIn(page: Page, f: Fixture) {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(f.email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: 60_000 });
}

const panel = (page: Page) => page.locator('section[aria-label="Assistência do agente"]');
const buttonSugerir = (page: Page) =>
  page.getByRole("button", { name: "Suggest reply", exact: true });

test.afterAll(async () => {
  for (const org of orgs) {
    const r = await db.from("organizations").delete().eq("id", org);
    if (r.error) throw r.error;
  }
  for (const user of users) {
    const r = await db.auth.admin.deleteUser(user);
    if (r.error) throw r.error;
  }
});

test("reject takes the suggestion off the screen and says it rejected; without published agent, failure names reason", async ({
  page,
}) => {
  const pool = new pg.Pool({ connectionString: credentials.dbUrl, max: 5 });
  try {
    const f = await fixture(pool);
    await signIn(page, f);
    await page.goto(`/app/inbox/${f.conversation}`);

    const generated = page.waitForResponse(
      (r) => r.url().endsWith("/draft-reply") && r.request().method() === "POST",
    );
    await buttonSugerir(page).click();
    const response = await generated;
    expect(response.status(), await response.text()).toBe(200);
    await expect(panel(page).getByText("Suggestion to review", { exact: true })).toBeVisible({
      timeout: 20_000,
    });
    await expect(panel(page).getByLabel("Suggested reply")).toBeVisible({ timeout: 20_000 });
    await page.screenshot({
      path: "evidence/triage-14set/740-to-suggestion-in-screen.png",
      fullPage: false,
    });

    await panel(page)
      .getByLabel("Feedback for the next suggestion")
      .fill("Muito formal para esta cliente.");
    await panel(page).getByRole("button", { name: "Reject", exact: true }).click();

    await expect(
      page.getByText("Suggestion rejected. Your feedback will be used for the next suggestion.", {
        exact: true,
      }),
      "a tela esvaziou sem dizer que a sugestão foi rejeitada",
    ).toBeVisible({ timeout: 20_000 });

    await expect(
      page.getByLabel("Suggested reply"),
      "cliquei em Rejeitar e o texto recusado continua na tela",
    ).toHaveCount(0, { timeout: 20_000 });
    await expect(
      page.getByRole("button", { name: "Reject", exact: true }),
      "a sugestão rejeitada continua oferecendo os botões de decisão",
    ).toHaveCount(0);
    await expect(
      panel(page),
      "o bloco 'Assistência do agente' continuou ocupando a faixa sem rascunho",
    ).toHaveCount(0, { timeout: 20_000 });
    await expect(
      buttonSugerir(page),
      "sem rascunho tem de sobrar o botão de ícone do compositor",
    ).toBeVisible();
    expect(
      (
        await pool.query(
          "select status from ai_reply_drafts where organization_id=$1 and conversation_id=$2 order by created_at desc limit 1",
          [f.org, f.conversation],
        )
      ).rows[0].status,
    ).toBe("dismissed");
    await page.screenshot({
      path: "evidence/triage-14set/740-b-rejected-exited-of-screen.png",
      fullPage: false,
    });

    await pool.query("update ai_agents set published_version_id=null where organization_id=$1 and id=$2", [
      f.org,
      f.agent,
    ]);
    const failed = page.waitForResponse(
      (r) => r.url().endsWith("/draft-reply") && r.request().method() === "POST",
    );
    await buttonSugerir(page).click();
    const refusal = await failed;
    expect(refusal.status()).toBe(422);
    expect((await refusal.json()).error.code).toBe("reply_no_agent");
    await expect(
      page.getByText(
        "No published agent handles this channel. Publish a version of the agent in AI › Agents.",
        { exact: false },
      ),
      "a falha não disse o motivo na tela",
    ).toBeVisible({ timeout: 15_000 });
    await page.screenshot({
      path: "evidence/triage-14set/740-c-failure-with-reason.png",
      fullPage: false,
    });
  } finally {
    await page.close();
    await pool.end();
  }
});
