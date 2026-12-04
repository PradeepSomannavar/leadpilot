import { randomInt, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { createClient } from "@supabase/supabase-js";
import { test, expect, type Page, type Response as BrowserResponse } from "./helpers/test";

import { credenciaisSupabaseDeTeste, destinoEhLocal } from "../../scripts/lib/env-de-teste";

interface E2ECreds {
  org_id: string;
  password: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
const EVIDENCE = path.join(process.cwd(), "loop/checkpoints/evidence/G4");

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

const credentials = credenciaisSupabaseDeTeste();
const db = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});

const SUFFIX = randomUUID().slice(0, 8);
const NAME_OF_CONTACT_ALHEIO = `Contato de outra empresa ${SUFFIX}`;
let orgAlheia = "";
let conversationOfOtherOrg = "";

async function insert(table: string, values: Record<string, unknown>): Promise<string> {
  const { data: date, error } = await db.from(table).insert(values).select("id").single();
  if (error) throw new Error(`${table}: ${error.message}`);
  return (date as { id: string }).id;
}

test.beforeAll(async () => {
  orgAlheia = await insert("organizations", {
    slug: `outra-empresa-${SUFFIX}`,
    legal_name: `Outra Empresa ${SUFFIX} LTDA`,
    display_name: `Outra Empresa ${SUFFIX}`,
  });
  const channel = await insert("channel_sessions", {
    organization_id: orgAlheia,
    waha_session_name: `escopo-${SUFFIX}`,
    display_name: `Canal alheio ${SUFFIX}`,
    status: "WORKING",
    webhook_secret_encrypted: "\\x00",
  });
  const contact = await insert("contacts", {
    organization_id: orgAlheia,
    name: NAME_OF_CONTACT_ALHEIO,
    phone_number: `+5511${randomInt(100000000, 1000000000)}`,
  });
  conversationOfOtherOrg = await insert("conversations", {
    organization_id: orgAlheia,
    contact_id: contact,
    channel_session_id: channel,
    status: "open",
    last_message_at: new Date().toISOString(),
  });
});

test.afterAll(async () => {
  if (orgAlheia) {
    const { error } = await db.from("organizations").delete().eq("id", orgAlheia);
    if (error) throw new Error("Não foi possível limpar a organização da prova de escopo.");
  }
});

test.describe("G4-02 — inbox with scope", () => {
  test("media maintains the scope of the organization, including in AAC reproduction", async ({ page }) => {
    test.setTimeout(60_000);
    const agent = creds.users.agent!;
    const session = createClient(credentials.url, credentials.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const marcador = randomUUID();
    const bytesLocal = Buffer.from(`midia-sintetica-a-${marcador}`);
    const bytesB = Buffer.from(`midia-sintetica-b-${marcador}`);
    const paths: string[] = [];
    let channel = "";
    let contact = "";
    let conversation = "";
    let message = "";

    try {
      const access = await session.auth.signInWithPassword({ email: agent.email, password: creds.password });
      expect(access.error).toBeNull();
      expect(access.data.user?.id).toBe(agent.id);
      const otherConversation = await session.from("conversations").select("id").eq("id", conversationOfOtherOrg);
      expect(otherConversation.error).toBeNull();
      expect(otherConversation.data).toEqual([]);

      channel = await insert("channel_sessions", {
        organization_id: creds.org_id,
        waha_session_name: `midia-escopo-${marcador}`,
        display_name: "Canal da prova de mídia",
        status: "WORKING",
        webhook_secret_encrypted: "\\x00",
      });
      contact = await insert("contacts", {
        organization_id: creds.org_id,
        display_name: "Contato da prova de mídia",
      });
      conversation = await insert("conversations", {
        organization_id: creds.org_id,
        contact_id: contact,
        channel_session_id: channel,
        assigned_to_user_id: agent.id,
        status: "open",
      });
      const pathLocal = `${creds.org_id}/${conversation}/${marcador}.ogg`;
      const pathB = `${orgAlheia}/${conversationOfOtherOrg}/${marcador}.ogg`;
      paths.push(pathLocal, pathB);
      for (const [pathLocal1, bytes] of [[pathLocal, bytesLocal], [pathB, bytesB]] as const) {
        const { error } = await db.storage.from("whatsapp-media").upload(pathLocal1, bytes, {
          contentType: "audio/ogg",
          upsert: false,
        });
        expect(error, "os objetos sintéticos precisam existir").toBeNull();
      }
      const controlB = await db.storage.from("whatsapp-media").download(pathB);
      expect(controlB.error).toBeNull();
      expect(Buffer.from(await controlB.data!.arrayBuffer())).toEqual(bytesB);

      message = await insert("messages", {
        organization_id: creds.org_id,
        contact_id: contact,
        conversation_id: conversation,
        channel_session_id: channel,
        direction: "outbound",
        type: "audio",
        status: "sent",
        sent_via: "user",
        sent_by_user_id: agent.id,
        media_mime: "audio/ogg",
        media_size_bytes: bytesLocal.length,
        media_storage_path: pathLocal,
      });
      const reading = await session.from("messages")
        .select("id, organization_id, media_storage_path")
        .eq("id", message)
        .eq("organization_id", creds.org_id)
        .single();
      expect(reading.error).toBeNull();
      expect(reading.data).toEqual({
        id: message,
        organization_id: creds.org_id,
        media_storage_path: pathLocal,
      });

      await login(page, agent.email);
      const endpoint = `/api/v1/messages/${message}/media`;
      const check = async () => {
        const response = await page.request.get(endpoint, { maxRedirects: 0 });
        expect(response.status()).toBe(302);
        const location = response.headers().location;
        expect(location).toBeTruthy();
        const file = await page.request.get(location!);
        expect(file.status()).toBe(200);
        expect(await file.body()).toEqual(bytesLocal);
      };
      await check();

      const switchPath = async (pathLocal1: string) => {
        const change = await session.from("messages")
          .update({ media_storage_path: pathLocal1 })
          .eq("id", message)
          .eq("organization_id", creds.org_id)
          .select("media_storage_path")
          .single();
        expect(change.error).toBeNull();
        expect(change.data?.media_storage_path).toBe(pathLocal1);
      };
      await switchPath(pathB);
      for (const url of [endpoint, `${endpoint}?formato=aac`]) {
        const response = await page.request.get(url, { maxRedirects: 0 });
        expect(response.status()).toBe(404);
        expect(response.headers().location).toBeUndefined();
        expect(await response.json()).toMatchObject({
          error: { code: "not_found", message: "Message has no media." },
        });
        expect((await response.body()).includes(bytesB)).toBe(false);
      }
      await switchPath(pathLocal);
      await check();
    } finally {
      const failures: string[] = [];
      for (const [table, id] of [
        ["messages", message],
        ["conversations", conversation],
        ["contacts", contact],
        ["channel_sessions", channel],
      ] as const) {
        if (!id) continue;
        const { error } = await db.from(table).delete().eq("id", id).eq("organization_id", creds.org_id);
        if (error) failures.push(table);
      }
      if (paths.length > 0) {
        const { error } = await db.storage.from("whatsapp-media").remove(paths);
        if (error) failures.push("objetos sintéticos");
      }
      const { error } = await session.auth.signOut();
      if (error) failures.push("sessão de teste");
      expect(failures, "a prova de mídia precisa limpar seus próprios recursos").toEqual([]);
    }
  });

  test("agent in own* mode: sees My and Queue, DOES NOT see All", async ({ page }) => {
    await login(page, creds.users.agent!.email);
    await page.goto("/app/inbox");
    await expect(page.getByRole("tab", { name: /Minhas/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: /Fila/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: /Todas/ })).toHaveCount(0);
    await page.screenshot({ path: path.join(EVIDENCE, "G4-02-inbox-scope-agent.png"), fullPage: true });
  });

  test("manager: see the All view", async ({ page }) => {
    await login(page, creds.users.manager!.email);
    await page.goto("/app/inbox");
    await expect(page.getByRole("tab", { name: /Todas/ })).toBeVisible();
    await page.screenshot({ path: path.join(EVIDENCE, "G4-02-inbox-scope-manager.png"), fullPage: true });
  });

  test("deep-link for out-of-scope conversation → clear empty state (no stack trace)", async ({
    page,
  }) => {
    await login(page, creds.users.agent!.email);
    await page.request.get("/api/v1/conversations/00000000-0000-4000-8000-0000000000ff");
    await page.goto("/app/inbox/00000000-0000-4000-8000-0000000000ff");
    await expect(page.getByText(/fora do seu acesso/i)).toBeVisible({ timeout: 15_000 });
  });

  test("deep-link to conversation from ANOTHER organization → same message, never the conversation", async ({
    page,
  }) => {
    await login(page, creds.users.agent!.email);
    await page.request.get(`/api/v1/conversations/${conversationOfOtherOrg}`);
    await page.goto(`/app/inbox/${conversationOfOtherOrg}`);
    await expect(page.getByText(/fora do seu acesso/i)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(NAME_OF_CONTACT_ALHEIO)).toHaveCount(0);
  });

  test("deep-link with MALFORMED id → the same message, not an empty conversation", async ({
    page,
  }) => {
    await login(page, creds.users.agent!.email);

    const response = await page.request.get("/api/v1/conversations/undefined");
    expect(response.status()).toBe(404);

    await page.goto("/app/inbox/undefined");
    await expect(page.getByText(/fora do seu acesso/i)).toBeVisible({ timeout: 15_000 });
  });
});

for (const origem of ["contato", "negocio"] as const) {
  for (const quantityOfChannels of [1, 2] as const) {
    test(`registration of ${origem}, ${quantityOfChannels} channel(s): saves, assumes and opens in own`, async ({
      page,
    }) => {
      expect(destinoEhLocal(credentials.url), "esta semeadura só pode usar Supabase local").toBe(
        true,
      );
      const marcador = randomUUID().replaceAll("-", "");
      const users: string[] = [];
      let organization = "";
      const name = `Contato cadastro ${marcador.slice(0, 8)}`;
      const titulo = `Negócio em edição ${marcador.slice(0, 8)}`;
      const description = "Condição combinada antes do subcadastro";
      const phone = `+55119${randomInt(10000000, 100000000)}`;
      const posts: Array<{ caminho: string; corpo: Record<string, unknown> }> = [];
      page.on("request", (order) => {
        if (order.method() !== "POST") return;
        const pathLocal1 = new URL(order.url()).pathname;
        if (pathLocal1 === "/api/v1/conversations/open-with-contact" || pathLocal1.endsWith("/claim")) {
          posts.push({ caminho: pathLocal1, corpo: order.postDataJSON() as Record<string, unknown> });
        }
      });
      const waitPost = (pathLocal1: string): Promise<BrowserResponse> =>
        page.waitForResponse(
          (response) =>
            response.request().method() === "POST" && new URL(response.url()).pathname === pathLocal1,
        );

      try {
        for (const role of ["atendente", "colega"]) {
          const { data: date, error } = await db.auth.admin.createUser({
            email: `cadastro-${role}-${marcador}@invariant.test`,
            password: creds.password,
            email_confirm: true,
            user_metadata: { full_name: `Pessoa ${role} da prova` },
          });
          expect(error, "os usuários sintéticos precisam existir").toBeNull();
          expect(date.user).not.toBeNull();
          users.push(date.user!.id);
        }
        const attendant = users[0]!;
        const colleague = users[1]!;
        organization = await insert("organizations", {
          slug: `cad-${marcador}`,
          legal_name: `Cadastro ${marcador} LTDA`,
          display_name: "Organização da prova de cadastro",
          onboarded_at: new Date().toISOString(),
          settings: { visibility_mode: "own" },
        });
        const { error: linksError } = await db.from("user_organizations").insert(
          users.map((user_id) => ({
            user_id,
            organization_id: organization,
            role: "agent",
            accepted_at: new Date().toISOString(),
          })),
        );
        expect(linksError).toBeNull();
        const pipeline = await insert("crm_pipelines", {
          organization_id: organization,
          name: "Funil da prova de cadastro",
          slug: "cadastro-prova",
        });
        await insert("crm_stages", {
          organization_id: organization,
          pipeline_id: pipeline,
          name: "Entrada da prova",
          slug: "entrada",
          position: 1000,
        });
        const channels: string[] = [];
        for (let i = 1; i <= quantityOfChannels; i++) {
          channels.push(
            await insert("channel_sessions", {
              organization_id: organization,
              waha_session_name: `cadastro-${marcador}-${i}`,
              display_name: `Canal ${i} da prova`,
              phone_number: `+551198765430${i}`,
              status: "WORKING",
              webhook_secret_encrypted: "\\x00",
            }),
          );
        }
        const contactOfColleague = await insert("contacts", {
          organization_id: organization,
          name: "Contato já atendido pelo colega",
          phone_number: `${phone.slice(0, -1)}${(Number(phone.at(-1)) + 1) % 10}`,
        });
        const conversationOfColleague = await insert("conversations", {
          organization_id: organization,
          contact_id: contactOfColleague,
          channel_session_id: channels[0],
          assigned_to_user_id: colleague,
          assignee_kind: "user",
          bot_silenced_until: "infinity",
          status: "open",
        });
        const controlBefore = await db
          .from("conversations")
          .select("*")
          .eq("organization_id", organization)
          .eq("id", conversationOfColleague)
          .single();
        expect(controlBefore.error).toBeNull();

        await login(page, `cadastro-atendente-${marcador}@invariant.test`);
        await page.goto(origem === "contato" ? "/app/contacts" : `/app/pipelines/${pipeline}`);
        if (origem === "negocio") {
          await page.getByRole("button", { name: "New deal", exact: true }).click();
          const deal = page.getByRole("dialog", { name: "New deal", exact: true });
          await deal.getByLabel("Title", { exact: true }).fill(titulo);
          await deal.getByLabel("Description", { exact: true }).fill(description);
          await deal.getByLabel(/^Valor \(/).fill("123,45");
          await deal.getByRole("button", { name: "Create contact", exact: true }).click();
        } else {
          await page.getByRole("button", { name: "New contact", exact: true }).click();
        }
        const registration = page.getByRole("dialog", { name: "New contact", exact: true });
        await registration.getByLabel("Name", { exact: true }).fill(name);
        await registration.getByLabel(/^Telefone/).fill(phone);
        const contactSaved = waitPost("/api/v1/contacts");
        const opening = waitPost("/api/v1/conversations/open-with-contact");
        const claim = page.waitForResponse(
          (response) =>
            response.request().method() === "POST" &&
            new URL(response.url()).pathname.endsWith("/claim"),
        );
        if (origem === "negocio") {
          await expect(
            registration.getByRole("button", { name: "Save and start conversation", exact: true }),
          ).toHaveCount(0);
          await registration.getByRole("button", { name: "Create contact", exact: true }).click();
        } else {
          await registration
            .getByRole("button", { name: "Save and start conversation", exact: true })
            .click();
        }
        const responseContact = await contactSaved;
        expect(responseContact.status()).toBe(201);
        const contactId = ((await responseContact.json()) as { data: { contact: { id: string } } })
          .data.contact.id;
        expect(contactId).toBeTruthy();

        let dealId: string | null = null;
        if (origem === "negocio") {
          const deal = page.getByRole("dialog", { name: "New deal", exact: true });
          await expect(deal.getByLabel("Title", { exact: true })).toHaveValue(titulo);
          await expect(deal.getByLabel("Description", { exact: true })).toHaveValue(description);
          await expect(deal.getByLabel(/^Valor \(/)).toHaveValue("123,45");
          const before = await db
            .from("crm_leads")
            .select("id", { count: "exact", head: true })
            .eq("organization_id", organization)
            .eq("title", titulo);
          expect(before.error).toBeNull();
          expect(before.count).toBe(0);
          expect(posts).toEqual([]);
          const leadSaved = waitPost("/api/v1/leads");
          await deal
            .getByRole("button", { name: "Save and start conversation", exact: true })
            .click();
          const responseLead = await leadSaved;
          expect(responseLead.status()).toBe(201);
          dealId = ((await responseLead.json()) as { data: { id: string } }).data.id;
          const persistido = await db
            .from("crm_leads")
            .select("contact_id, title, description, value_cents, owner_user_id, owner_kind")
            .eq("organization_id", organization)
            .eq("id", dealId)
            .single();
          expect(persistido.error).toBeNull();
          expect(persistido.data).toEqual({
            contact_id: contactId,
            title: titulo,
            description: description,
            value_cents: 12345,
            owner_user_id: attendant,
            owner_kind: "user",
          });
        }
        const channelChosen = channels[quantityOfChannels - 1]!;
        if (quantityOfChannels === 2) {
          const choice = page.getByRole("dialog", {
            name: "Choose the channel to start the conversation",
            exact: true,
          });
          await expect(choice).toBeVisible();
          expect(posts).toEqual([]);
          await choice.getByRole("radio", { name: /Canal 2 da prova/ }).check();
          await choice.getByRole("button", { name: "Start conversation", exact: true }).click();
        }
        const responseOpening = await opening;
        expect(responseOpening.status()).toBe(200);
        const conversationId = (
          (await responseOpening.json()) as { data: { conversation_id: string } }
        ).data.conversation_id;
        expect((await claim).status()).toBe(409);
        expect(posts).toEqual([
          {
            caminho: "/api/v1/conversations/open-with-contact",
            corpo: {
              contact_id: contactId,
              ...(origem === "contato" ? { phone_number: phone } : {}),
              channel_session_id: channelChosen,
            },
          },
          {
            caminho: `/api/v1/conversations/${conversationId}/claim`,
            corpo: { expected_assignee: null },
          },
        ]);
        await page.waitForURL(
          (url) => url.pathname === "/app/inbox" && url.searchParams.get("id") === conversationId,
        );
        await expect(page.getByRole("heading", { name: name, exact: true })).toBeVisible();
        await expect(page.getByTestId("canal-da-conversa")).toHaveText(
          `Canal ${quantityOfChannels} da prova`,
        );
        await expect(page.getByTestId("comando-da-conversa")).toContainText(
          "Pessoa atendente da prova",
        );
        const reading = await page.request.get(`/api/v1/conversations/${conversationId}`);
        expect(reading.status()).toBe(200);
        const conversation = ((await reading.json()) as { data: Record<string, unknown> }).data;
        expect(conversation).toMatchObject({
          contact_id: contactId,
          channel_session_id: channelChosen,
          assigned_to_user_id: attendant,
          assignee_kind: "user",
          bot_silenced_until: "infinity",
        });
        const outOfEscopo = await page.request.get(`/api/v1/conversations/${conversationOfColleague}`);
        expect(outOfEscopo.status()).toBe(404);
        await expect
          .poll(async () => {
            const audit = await db
              .from("api_audit_log")
              .select("id", { count: "exact", head: true })
              .eq("organization_id", organization)
              .eq("resource_id", conversationId)
              .eq("action", "conversation.claimed");
            expect(audit.error).toBeNull();
            return audit.count;
          })
          .toBe(1);
        const controlAfter = await db
          .from("conversations")
          .select("*")
          .eq("organization_id", organization)
          .eq("id", conversationOfColleague)
          .single();
        expect(controlAfter.error).toBeNull();
        expect(controlAfter.data).toEqual(controlBefore.data);
        const evidencias = path.join(process.cwd(), "evidence/cadastro-conversa");
        fs.mkdirSync(evidencias, { recursive: true });
        const file = `${origem}-${quantityOfChannels}-canais`;
        await page.screenshot({ path: path.join(evidencias, `${file}.png`), fullPage: true });
        fs.writeFileSync(
          path.join(evidencias, `${file}.json`),
          JSON.stringify(
            {
              head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
              run_id: process.env.GITHUB_RUN_ID ?? null,
              origem,
              quantidadeDeCanais: quantityOfChannels,
              organizacao: organization,
              atendente: attendant,
              contatoId: contactId,
              negocioId: dealId,
              conversaId: conversationId,
              canalEscolhido: channelChosen,
              atribuicao: conversation.assigned_to_user_id,
              claim_cliente: 409,
              auditoria_claim: 1,
              conversa_do_colega: 404,
              controle_inalterado: true,
            },
            null,
            2,
          ),
        );
      } finally {
        const failures: string[] = [];
        if (organization) {
          const { error } = await db.from("organizations").delete().eq("id", organization);
          if (error) failures.push("organização da prova de cadastro");
        }
        for (const id of users) {
          const { error } = await db.auth.admin.deleteUser(id);
          if (error) failures.push("usuário da prova de cadastro");
        }
        expect(failures, "a prova deve limpar apenas seus próprios recursos").toEqual([]);
      }
    });
  }
}
