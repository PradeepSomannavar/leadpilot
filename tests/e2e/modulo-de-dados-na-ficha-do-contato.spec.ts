import * as fs from "node:fs";
import * as path from "node:path";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { expect, test, type Page } from "./helpers/test";
import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";

const ESPERA = 20_000;
const OBJETO = "marcacao";
const ROTULO = "Odontograma";

function identidade(sufixo: string) {
  const publicador = `clinicae2e${sufixo}`;
  const modulo = "odontograma";
  return { publicador, modulo, tabela: `m_${publicador}_${modulo}_${OBJETO}` };
}

function lerCreds(): {
  org_id: string;
  password: string;
  users: Record<string, { id?: string; email: string }>;
} {
  const caminho = path.join(process.cwd(), ".e2e-creds.json");
  return JSON.parse(fs.readFileSync(caminho, "utf8"));
}

function banco(): SupabaseClient {
  const { url, serviceRole } = credenciaisSupabaseDeTeste();
  return createClient(url, serviceRole, { auth: { persistSession: false } });
}

function manifesto(id: ReturnType<typeof identidade>) {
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
          slug: OBJETO,
          rotulo: { "pt-BR": ROTULO },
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
      title: { "pt-BR": ROTULO },
      summary: { "pt-BR": "Dente a dente" },
      category: "productivity",
      icon: "ListChecks",
    },
    configuration: {},
    contributions: {},
  };
}

async function instalarModuloDeDados(db: SupabaseClient, orgId: string, id: ReturnType<typeof identidade>) {
  const creds = lerCreds();
  // A chave do seed é `dono` (scripts/seed-e2e-credentials.ts:84), não `owner`.
  const dono = creds.users.dono ?? creds.users.admin;
  if (!dono?.id) throw new Error(".e2e-creds.json sem o id do dono/admin");

  // Administrador da INSTALAÇÃO: é dele a autoridade de instalar (não-negociável 4).
  await db.from("platform_admins").upsert(
    {
      user_id: dono.id,
      granted_by: dono.id,
      scope: "full",
      mfa_required: false,
      reason: "Fixture E2E do módulo de dados",
    },
    { onConflict: "user_id" },
  );

  const m = manifesto(id);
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

  const admissao = await db.rpc("fn_extensions_admit_catalog", {
    p_actor: dono.id,
    p_operation: randomUUID(),
    p_snapshot: snapshot,
    p_digest: createHash("sha256").update(JSON.stringify(snapshot)).digest("hex"),
  });
  if (admissao.error) throw new Error(`admitir: ${admissao.error.message}`);
  const catalogId = (admissao.data as { catalog_id: string }).catalog_id;

  const preparo = await db.rpc("fn_extensions_prepare_install", {
    p_actor: dono.id,
    p_operation: randomUUID(),
    p_catalog: catalogId,
    p_publisher: id.publicador,
    p_name: id.modulo,
    p_version: "1.0.0",
    p_expected_installation_revision: null,
  });
  if (preparo.error) throw new Error(`preparar: ${preparo.error.message}`);

  // É ESTA chamada que compila as tabelas do módulo, na mesma transação do recibo.
  const conclusao = await db.rpc("fn_extensions_finish_install", {
    p_actor: dono.id,
    p_operation: (preparo.data as { id: string }).id,
    p_manifest: m,
    p_sha256: sha,
    p_byte_length: Buffer.byteLength(doc),
    p_document: doc,
  });
  if (conclusao.error) throw new Error(`concluir: ${conclusao.error.message}`);

  const { data: contato, error: erroContato } = await db
    .from("contacts")
    .insert({ organization_id: orgId, name: "Paciente do Odontograma E2E" })
    .select("id")
    .single();
  if (erroContato) throw new Error(`contato: ${erroContato.message}`);

  const limite = Date.now() + 20_000;
  let erroFicha: { message: string } | null = null;
  for (;;) {
    const r = await db.from(id.tabela).insert({
      organization_id: orgId,
      paciente_id: contato!.id,
      dente: 11,
      condicao: "restaurado",
      valor_cents: 12500,
      valor_moeda: "BRL",
    });
    erroFicha = r.error;
    if (!erroFicha) break;
    const aindaNaoVisivel = /schema cache/i.test(erroFicha.message);
    if (!aindaNaoVisivel || Date.now() > limite) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (erroFicha) throw new Error(`ficha: ${erroFicha.message}`);

  return { contatoId: contato!.id as string };
}

async function entrar(page: Page) {
  const creds = lerCreds();
  const usuario = creds.users.manager ?? creds.users.admin;
  if (!usuario) throw new Error(".e2e-creds.json sem usuário");
  await page.goto("/login");
  await page.locator("#email").fill(usuario.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: ESPERA });
  return creds;
}

test("a ficha do contato mostra o que o módulo de dados guarda, com o rótulo do autor", async ({
  page,
}) => {
  const creds = lerCreds();
  if (!creds.org_id) throw new Error(".e2e-creds.json sem org_id");
  const db = banco();
  const id = identidade("a");
  const { contatoId } = await instalarModuloDeDados(db, creds.org_id, id);

  await entrar(page);
  await page.goto(`/app/contacts/${contatoId}`);

  // O rótulo é o que o AUTOR declarou — não o slug do objeto, não o nome da tabela.
  await expect(page.getByText(ROTULO, { exact: true })).toBeVisible({ timeout: ESPERA });
  await expect(page.getByText("restaurado")).toBeVisible({ timeout: ESPERA });

  // Dinheiro formatado. O banco guarda 12500 centavos; a tela que mostrasse "12500" estaria
  // mostrando o banco por dentro.
  await expect(page.getByText(/125,00/)).toBeVisible({ timeout: ESPERA });
  await expect(page.getByText("12500", { exact: true })).toHaveCount(0);
});

test("módulo removido: o painel sai e a ficha do contato segue inteira", async ({ page }) => {
  const creds = lerCreds();
  const dono = creds.users.dono ?? creds.users.admin;
  if (!dono?.id) throw new Error(".e2e-creds.json sem dono/admin com id");
  const db = banco();
  const id = identidade("b");
  const { contatoId } = await instalarModuloDeDados(db, creds.org_id, id);

  const { data: instalacao, error: erroLeitura } = await db
    .from("extension_installations")
    .select("id, revision")
    .eq("publisher", id.publicador)
    .eq("name", id.modulo)
    .is("removed_at", null)
    .single();
  if (erroLeitura) throw new Error(`ler instalação: ${erroLeitura.message}`);

  const { randomUUID } = await import("node:crypto");
  const remocao = await db.rpc("fn_extensions_remove_installation", {
    p_actor: dono.id,
    p_operation: randomUUID(),
    p_installation: instalacao!.id,
    p_expected_installation_revision: instalacao!.revision,
  });
  if (remocao.error) throw new Error(`remover: ${remocao.error.message}`);

  await entrar(page);
  await page.goto(`/app/contacts/${contatoId}`);

  // A ficha carregou — é esta asserção que dá sentido à de baixo. Sem ela, "não vejo o painel"
  // também passaria numa página que não carregou nada.
  await expect(page.getByText("Paciente do Odontograma E2E").first()).toBeVisible({
    timeout: ESPERA,
  });
  await expect(page.getByText(ROTULO, { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Não foi possível carregar/i)).toHaveCount(0);

  // E o dado NÃO foi apagado: remover é lógico.
  const { count } = await db
    .from(id.tabela)
    .select("id", { count: "exact", head: true })
    .eq("organization_id", creds.org_id);
  expect(count ?? 0).toBeGreaterThan(0);
});
