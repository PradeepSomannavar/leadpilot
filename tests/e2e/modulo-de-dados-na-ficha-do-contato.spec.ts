import * as fs from "node:fs";
import * as path from "node:path";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { expect, test, type Page } from "./helpers/test";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const WAIT = 20_000;
const OBJECT = "marcacao";
const LABEL = "Odontograma";

function identity(suffix: string) {
  const publicador = `clinicae2e${suffix}`;
  const mod = "odontograma";
  return { publicador, modulo: mod, tabela: `m_${publicador}_${mod}_${OBJECT}` };
}

function readCreds(): {
  org_id: string;
  password: string;
  users: Record<string, { id?: string; email: string }>;
} {
  const pathLocal = path.join(process.cwd(), ".e2e-creds.json");
  return JSON.parse(fs.readFileSync(pathLocal, "utf8"));
}

function database(): SupabaseClient {
  const { url, serviceRole } = credenciaisSupabaseDeTeste();
  return createClient(url, serviceRole, { auth: { persistSession: false } });
}

function manifest(id: ReturnType<typeof identity>) {
  return {
    format_version: 1,
    profile: "data",
    publisher: id.publicador,
    name: id.modulo,
    version: "1.0.0",
    license: "MIT",
    host_api: { min: 2, max: 2 },
    permissions: ["dados.proprios"],
    dependencies: [],
    data: {
      mode: "declarado",
      objetos: [
        {
          slug: OBJECT,
          rotulo: { "pt-BR": LABEL },
          campos: [
            { slug: "dente", tipo: "inteiro", obrigatorio: true },
            { slug: "condicao", tipo: "texto", obrigatorio: true },
            { slug: "valor", tipo: "dinheiro" },
          ],
          refs: [{ slug: "paciente", entidade: "contato", obrigatorio: true, ao_apagar: "cascata" }],
        },
      ],
    },
    display: {
      title: { "pt-BR": LABEL },
      summary: { "pt-BR": "Dente a dente" },
      category: "productivity",
      icon: "ListChecks",
    },
    configuration: {},
    contributions: {},
  };
}

async function installModuleOfDate(db: SupabaseClient, orgId: string, id: ReturnType<typeof identity>) {
  const creds = readCreds();
  const owner = creds.users.dono ?? creds.users.admin;
  if (!owner?.id) throw new Error(".e2e-creds.json sem o id do dono/admin");

  await db.from("platform_admins").upsert(
    {
      user_id: owner.id,
      granted_by: owner.id,
      scope: "full",
      mfa_required: false,
      reason: "Fixture E2E do módulo de dados",
    },
    { onConflict: "user_id" },
  );

  const m = manifest(id);
  const doc = JSON.stringify(m);
  const { createHash, randomUUID } = await import("node:crypto");
  const sha = createHash("sha256").update(doc).digest("hex");

  const entrada = {
    publisher: id.publicador,
    name: id.modulo,
    version: "1.0.0",
    license: "MIT",
    host_api: m.host_api,
    display: m.display,
    permissions: m.permissions,
    sha256: sha,
    byte_length: Buffer.byteLength(doc),
  };
  const snapshot = {
    format_version: 1,
    origin: `https://modulo-de-dados-${id.publicador}.e2e.invalid`,
    revision: 1,
    entries: [entrada],
  };

  const admission = await db.rpc("fn_extensions_admit_catalog", {
    p_actor: owner.id,
    p_operation: randomUUID(),
    p_snapshot: snapshot,
    p_digest: createHash("sha256").update(JSON.stringify(snapshot)).digest("hex"),
  });
  if (admission.error) throw new Error(`admitir: ${admission.error.message}`);
  const catalogId = (admission.data as { catalog_id: string }).catalog_id;

  const preparation = await db.rpc("fn_extensions_prepare_install", {
    p_actor: owner.id,
    p_operation: randomUUID(),
    p_catalog: catalogId,
    p_publisher: id.publicador,
    p_name: id.modulo,
    p_version: "1.0.0",
    p_expected_installation_revision: null,
  });
  if (preparation.error) throw new Error(`preparar: ${preparation.error.message}`);

  const conclusion = await db.rpc("fn_extensions_finish_install", {
    p_actor: owner.id,
    p_operation: (preparation.data as { id: string }).id,
    p_manifest: m,
    p_sha256: sha,
    p_byte_length: Buffer.byteLength(doc),
    p_document: doc,
  });
  if (conclusion.error) throw new Error(`concluir: ${conclusion.error.message}`);

  const { data: contact, error: errorContact } = await db
    .from("contacts")
    .insert({ organization_id: orgId, name: "Paciente do Odontograma E2E" })
    .select("id")
    .single();
  if (errorContact) throw new Error(`contato: ${errorContact.message}`);

  const limit = Date.now() + 20_000;
  let errorFicha: { message: string } | null = null;
  for (;;) {
    const r = await db.from(id.tabela).insert({
      organization_id: orgId,
      paciente_id: contact!.id,
      dente: 11,
      condicao: "restaurado",
      valor_cents: 12500,
      valor_moeda: "BRL",
    });
    errorFicha = r.error;
    if (!errorFicha) break;
    const stillNotVisible = /schema cache/i.test(errorFicha.message);
    if (!stillNotVisible || Date.now() > limit) break;
    await new Promise((resolves) => setTimeout(resolves, 500));
  }
  if (errorFicha) throw new Error(`ficha: ${errorFicha.message}`);

  return { contatoId: contact!.id as string };
}

async function signIn(page: Page) {
  const creds = readCreds();
  const user = creds.users.manager ?? creds.users.admin;
  if (!user) throw new Error(".e2e-creds.json sem usuário");
  await page.goto("/login");
  await page.locator("#email").fill(user.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: WAIT });
  return creds;
}

test("the contact sheet shows what the data module stores, with the author's label", async ({
  page,
}) => {
  const creds = readCreds();
  if (!creds.org_id) throw new Error(".e2e-creds.json sem org_id");
  const db = database();
  const id = identity("a");
  const { contatoId: contactId } = await installModuleOfDate(db, creds.org_id, id);

  await signIn(page);
  await page.goto(`/app/contacts/${contactId}`);

  await expect(page.getByText(LABEL, { exact: true })).toBeVisible({ timeout: WAIT });
  await expect(page.getByText("restaurado")).toBeVisible({ timeout: WAIT });

  await expect(page.getByText(/125,00/)).toBeVisible({ timeout: WAIT });
  await expect(page.getByText("12500", { exact: true })).toHaveCount(0);
});

test("module removed: the panel comes out and the contact plug remains intact", async ({ page }) => {
  const creds = readCreds();
  const owner = creds.users.dono ?? creds.users.admin;
  if (!owner?.id) throw new Error(".e2e-creds.json sem dono/admin com id");
  const db = database();
  const id = identity("b");
  const { contatoId: contactId } = await installModuleOfDate(db, creds.org_id, id);

  const { data: installation, error: errorReading } = await db
    .from("extension_installations")
    .select("id, revision")
    .eq("publisher", id.publicador)
    .eq("name", id.modulo)
    .is("removed_at", null)
    .single();
  if (errorReading) throw new Error(`ler instalação: ${errorReading.message}`);

  const { randomUUID } = await import("node:crypto");
  const removal = await db.rpc("fn_extensions_remove_installation", {
    p_actor: owner.id,
    p_operation: randomUUID(),
    p_installation: installation!.id,
    p_expected_installation_revision: installation!.revision,
  });
  if (removal.error) throw new Error(`remover: ${removal.error.message}`);

  await signIn(page);
  await page.goto(`/app/contacts/${contactId}`);

  await expect(page.getByText("Paciente do Odontograma E2E").first()).toBeVisible({
    timeout: WAIT,
  });
  await expect(page.getByText(LABEL, { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Não foi possível carregar/i)).toHaveCount(0);

  const { count } = await db
    .from(id.tabela)
    .select("id", { count: "exact", head: true })
    .eq("organization_id", creds.org_id);
  expect(count ?? 0).toBeGreaterThan(0);
});
