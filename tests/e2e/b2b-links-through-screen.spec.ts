import { mkdirSync } from "node:fs";

import { createClient } from "@supabase/supabase-js";

import { testSupabaseCredentials } from "../../scripts/lib/test-env";
import { waitForRevealOnLoads, test, expect, type Page } from "./helpers/test";
import { readCredentials, loginAsAdmin, type E2eCredentials } from "./helpers/login-admin";

test.describe.configure({ mode: "serial", timeout: 90_000 });

const credentials = testSupabaseCredentials();
const db = createClient(credentials.url, credentials.serviceRole, {
  auth: { persistSession: false },
});

const KEY_MODULE = "MODULE_CRM_B2B";
const WAIT = 30_000;
const EVIDENCE = "evidence/2026-11-09-b2b-links-through-screen";
const suffix = Date.now().toString(36).slice(-5);
const COMPANY = `Família E2E ${suffix}`;
const PERSON = `Ana Diretora ${suffix}`;
const CONTACT = `Ana WhatsApp ${suffix}`;
const EMAIL_OF_FICHA = `ana.${suffix}@exemplo.test`;
const PHONE = `+55169${Date.now().toString().slice(-8)}`;

const PERSON_NEW = `Carlos Novo ${suffix}`;
const DIGITS_NEW = (Number(Date.now().toString().slice(-8)) + 1).toString().padStart(8, "0");
const PHONE_NEW = `+55169${DIGITS_NEW}`;
const EMAIL_NEW = `carlos.${suffix}@exemplo.test`;

let creds: E2eCredentials;


let page: Page;
let moduleBefore: string | null = null;
let orgId: string;
let companyId: string;
let personId: string;
let contactId: string;
let personNewId: string | undefined;
let leadId: string | undefined;

async function module(value: "ligado" | "desligado") {
  const r = await db
    .from("platform_config")
    .upsert(
      { key: KEY_MODULE, value: value === "ligado" ? "enabled" : value === "desligado" ? "disabled" : value, is_secret: false, seeded_from_env: false },
      { onConflict: "key" },
    );
  if (r.error) throw r.error;
}

test.beforeAll(async ({ browser }, testInfo) => {
  mkdirSync(EVIDENCE, { recursive: true });
  creds = readCredentials();
  const current = await db
    .from("platform_config")
    .select("value")
    .eq("key", KEY_MODULE)
    .maybeSingle();
  if (current.error) throw current.error;
  moduleBefore = (current.data?.value as string | null) ?? null;

  const org = await db.from("organizations").select("id").eq("slug", "e2e-test-org").single();
  if (org.error ?? !org.data) throw org.error ?? new Error('organização "e2e-test-org" não encontrada');
  orgId = (org.data as { id: string }).id;

  const e = await db
    .from("companies")
    .insert({ organization_id: orgId, legal_name: `${COMPANY} Ltda`, trade_name: COMPANY })
    .select("id")
    .single();
  if (e.error) throw e.error;
  companyId = e.data.id as string;

  const p = await db
    .from("people")
    .insert({
      organization_id: orgId,
      full_name: PERSON,
      normalized_name: PERSON.toLowerCase(),

      email: EMAIL_OF_FICHA,
    })
    .select("id")
    .single();
  if (p.error) throw p.error;
  personId = p.data.id as string;


  const c = await db
    .from("contacts")
    .insert({ organization_id: orgId, phone_number: PHONE, display_name: CONTACT })
    .select("id")
    .single();
  if (c.error) throw c.error;
  contactId = c.data.id as string;

  page = await browser.newPage({
    baseURL: testInfo.project.use.baseURL,
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  waitForRevealOnLoads(page);
  creds = await loginAsAdmin(page, creds);
});

test.afterAll(async () => {
  await page?.close();
  if (leadId) {
    const lead = await db.from("contacts").select("person_id").eq("id", leadId).maybeSingle();
    await db.from("contacts").delete().eq("id", leadId);
    const personOfLead = (lead.data as { person_id: string | null } | null)?.person_id;
    if (personOfLead) await db.from("people").delete().eq("id", personOfLead);
  }
  if (personNewId) {
    await db.from("contacts").delete().eq("person_id", personNewId);
    await db.from("company_people").delete().eq("person_id", personNewId);
    await db.from("people").delete().eq("id", personNewId);
  }
  await db.from("contacts").delete().eq("id", contactId);
  await db.from("company_people").delete().eq("person_id", personId);
  await db.from("people").delete().eq("id", personId);
  await db.from("companies").delete().eq("id", companyId);
  if (moduleBefore === null) {
    await db.from("platform_config").delete().eq("key", KEY_MODULE);
  } else {
    await module(moduleBefore as "ligado" | "desligado");
  }
});

test("module turned off: the contact form remains as it was, without card or B2B call", async () => {
  await module("desligado");
  const callsB2B: string[] = [];
  page.on("request", (req) => {
    if (/\/api\/v1\/(contacts\/[^/]+\/person|people|companies|company-people)/.test(req.url())) {
      callsB2B.push(req.url());
    }
  });

  await page.goto(`/app/contacts/${contactId}`);
  await expect(page.getByRole("heading", { name: CONTACT })).toBeVisible({ timeout: WAIT });

  await page.waitForLoadState("networkidle");

  await expect(page.getByRole("heading", { name: "Person", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Link to a person" })).toHaveCount(0);
  expect(callsB2B).toEqual([]);
  await page.screenshot({ path: `${EVIDENCE}/1-contato-modulo-desligado.png`, fullPage: true });
});

test("connected module: connects contact and company using the person's profile and undoes it using the company's profile", async () => {
  await module("ligado");


  await page.goto(`/app/contacts/${contactId}`);
  await expect(page.getByText("This phone isn't linked to a person yet.")).toBeVisible({
    timeout: WAIT,
  });
  await page.screenshot({ path: `${EVIDENCE}/2-contato-sem-pessoa.png`, fullPage: true });


  await page.goto(`/app/people/${personId}`);
  await expect(page.getByRole("heading", { name: PERSON })).toBeVisible({ timeout: WAIT });
  await page.getByRole("button", { name: "Link contact" }).click();
  const dialogContact = page.getByRole("dialog");
  await dialogContact.getByPlaceholder("Search contact by name or phone").fill(CONTACT);
  await dialogContact.getByRole("button", { name: new RegExp(CONTACT) }).click();
  await dialogContact.getByRole("button", { name: "Link", exact: true }).click();
  await expect(dialogContact).toHaveCount(0);
  await expect(page.getByRole("link", { name: PHONE })).toBeVisible({ timeout: WAIT });



  await expect(page.getByText("from the person's record")).toBeVisible();
  await page.getByRole("button", { name: "Merge into contact" }).click();
  await expect(page.getByRole("link", { name: EMAIL_OF_FICHA })).toBeVisible({ timeout: WAIT });
  await expect(page.getByText("from the person's record")).toHaveCount(0);
  const withEmail = await db.from("contacts").select("email").eq("id", contactId).single();
  expect(withEmail.data?.email).toBe(EMAIL_OF_FICHA);


  await page.getByRole("button", { name: "Add to a company" }).click();
  const dialogCompany = page.getByRole("dialog");
  await dialogCompany.getByPlaceholder("Search company by name or tax ID").fill(COMPANY);
  await dialogCompany.getByRole("button", { name: new RegExp(COMPANY) }).click();
  await dialogCompany.getByLabel("Job title").fill("Diretora financeira");
  await dialogCompany.getByRole("switch").click();
  await page.screenshot({ path: `${EVIDENCE}/3-pessoa-adicionar-empresa.png` });
  await dialogCompany.getByRole("button", { name: "Add", exact: true }).click();
  await expect(dialogCompany).toHaveCount(0);
  await expect(page.getByRole("link", { name: COMPANY })).toBeVisible({ timeout: WAIT });
  await expect(page.getByText("Diretora financeira")).toBeVisible();
  await page.screenshot({ path: `${EVIDENCE}/4-pessoa-ligada.png`, fullPage: true });


  const links = await db
    .from("company_people")
    .select("organization_id, company_id, job_title, is_decision_maker")
    .eq("person_id", personId);
  expect(links.data).toEqual([
    {
      organization_id: orgId,
      company_id: companyId,
      job_title: "Diretora financeira",
      is_decision_maker: true,
    },
  ]);
  const contact = await db.from("contacts").select("person_id").eq("id", contactId).single();
  expect(contact.data?.person_id).toBe(personId);


  await page.goto(`/app/contacts/${contactId}`);
  await expect(page.getByRole("link", { name: PERSON })).toBeVisible({ timeout: WAIT });
  await expect(page.getByRole("link", { name: COMPANY })).toBeVisible();
  await page.screenshot({ path: `${EVIDENCE}/5-contato-com-pessoa.png`, fullPage: true });


  await page.goto(`/app/companies/${companyId}`);

  await expect(page.getByRole("link", { name: PERSON }).first()).toBeVisible({ timeout: WAIT });
  await page.screenshot({ path: `${EVIDENCE}/6-empresa-com-pessoa.png`, fullPage: true });
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("No person linked.")).toBeVisible({ timeout: WAIT });

  const after = await db.from("company_people").select("id").eq("person_id", personId);
  expect(after.data).toEqual([]);

  const person = await db.from("people").select("id").eq("id", personId);
  expect(person.data).toHaveLength(1);
  await page.screenshot({ path: `${EVIDENCE}/7-empresa-desvinculada.png`, fullPage: true });
});

test("manual registration: new person for the company, edit decision maker and new contact for the person", async () => {
  await module("ligado");


  await page.goto(`/app/companies/${companyId}`);
  await page.getByRole("button", { name: "Add person", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("Search person by name or email").fill(PERSON_NEW);
  await dialog.getByLabel("Job title").fill("Gerente comercial");
  const create = dialog.getByRole("button", { name: `Criar nova pessoa: ${PERSON_NEW}` });
  await expect(create).toBeEnabled({ timeout: WAIT });
  await page.screenshot({ path: `${EVIDENCE}/8-empresa-criar-pessoa-pelo-rodape.png` });
  await create.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("link", { name: PERSON_NEW }).first()).toBeVisible({ timeout: WAIT });

  const created = await db
    .from("people")
    .select("id")
    .eq("organization_id", orgId)
    .eq("full_name", PERSON_NEW)
    .single();
  expect(created.error).toBeNull();
  personNewId = (created.data as { id: string }).id;


  await page.getByRole("button", { name: `Editar vínculo: ${PERSON_NEW}` }).click();
  const edit = page.getByRole("dialog");
  await expect(edit.getByLabel("Job title")).toHaveValue("Gerente comercial");
  await edit.getByRole("switch").click();
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await expect(edit).toHaveCount(0);
  const bond = await db
    .from("company_people")
    .select("job_title, is_decision_maker")
    .eq("person_id", personNewId)
    .single();
  expect(bond.data).toEqual({ job_title: "Gerente comercial", is_decision_maker: true });
  await page.screenshot({ path: `${EVIDENCE}/9-empresa-decisor-editado.png`, fullPage: true });



  await page.getByRole("link", { name: PERSON_NEW }).first().click();
  await expect(page.getByRole("heading", { name: PERSON_NEW })).toBeVisible({ timeout: WAIT });
  await page.getByRole("button", { name: "Link contact" }).click();
  const search = page.getByRole("dialog");
  const typed = `16 9${DIGITS_NEW}`;
  await search.getByPlaceholder("Search contact by name or phone").fill(typed);
  await search.getByRole("button", { name: `Criar contato: ${typed}` }).click();

  const newValue = page.getByRole("dialog", { name: "New contact" });
  await expect(newValue.getByLabel("Phone")).toHaveValue(typed);
  await newValue.getByLabel("Email").fill(EMAIL_NEW);
  await page.screenshot({ path: `${EVIDENCE}/10-pessoa-novo-contato-telefone-e-email.png` });
  await newValue.getByRole("button", { name: "Create contact", exact: true }).click();
  await expect(newValue).toHaveCount(0);

  await expect(page.getByRole("link", { name: PHONE_NEW })).toBeVisible({ timeout: WAIT });
  await expect(page.getByText(EMAIL_NEW, { exact: true })).toBeVisible();
  await page.screenshot({ path: `${EVIDENCE}/10b-pessoa-telefone-e-email.png`, fullPage: true });

  const contacts = await db
    .from("contacts")
    .select("phone_number, email, name, organization_id")
    .eq("person_id", personNewId);
  expect(contacts.data).toEqual([
    { phone_number: PHONE_NEW, email: EMAIL_NEW, name: PERSON_NEW, organization_id: orgId },
  ]);


  await page.goto(`/app/companies/${companyId}`);
  const group = page.getByRole("listitem", { name: `Telefones e e-mails: ${PERSON_NEW}` });
  await expect(group.getByRole("link", { name: PHONE_NEW })).toBeVisible({ timeout: WAIT });
  await expect(group.getByText(EMAIL_NEW)).toBeVisible();
  await page.screenshot({ path: `${EVIDENCE}/10c-empresa-agrupada-por-pessoa.png`, fullPage: true });
});

test("WhatsApp lead: the contact form creates the person with their name and calls", async () => {
  await module("ligado");
  const nameOfLead = `Bruna Lead ${suffix}`;
  const c = await db
    .from("contacts")
    .insert({
      organization_id: orgId,
      phone_number: `+55169${(Number(DIGITS_NEW) + 1).toString().padStart(8, "0")}`,
      name: nameOfLead,
    })
    .select("id")
    .single();
  if (c.error) throw c.error;
  leadId = c.data.id as string;

  await page.goto(`/app/contacts/${leadId}`);
  await page.getByRole("button", { name: "Link to a person" }).click({ timeout: WAIT });
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByPlaceholder("Search person by name or email")).toHaveValue(nameOfLead);
  const create = dialog.getByRole("button", { name: `Criar nova pessoa: ${nameOfLead}` });
  await expect(create).toBeEnabled({ timeout: WAIT });
  await page.screenshot({ path: `${EVIDENCE}/11-contato-criar-pessoa.png` });
  await create.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("link", { name: nameOfLead })).toBeVisible({ timeout: WAIT });

  const lead = await db.from("contacts").select("person_id").eq("id", leadId).single();
  const person = await db
    .from("people")
    .select("full_name, organization_id")
    .eq("id", (lead.data as { person_id: string }).person_id)
    .single();
  expect(person.data).toEqual({ full_name: nameOfLead, organization_id: orgId });
  await page.screenshot({ path: `${EVIDENCE}/12-contato-com-pessoa-criada.png`, fullPage: true });
});
