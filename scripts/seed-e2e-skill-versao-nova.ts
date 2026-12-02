
import { createClient } from "@supabase/supabase-js";
import * as fs from "node:fs";
import * as path from "node:path";

import { anunciarDestino, credenciaisSupabaseDeTeste } from "./lib/env-de-teste";

const credentials = credenciaisSupabaseDeTeste();
anunciarDestino("seed-e2e-skill-versao-nova", credentials);

const admin = createClient(credentials.url, credentials.serviceRole, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");


const NAME = "E2E Versão Nova";

const DESCRIPTION_OLDEST = "Atende o cliente pelo WhatsApp e fecha o agendamento.";
const DESCRIPTION_NEW =
  "Atende o cliente pelo WhatsApp, fecha o agendamento e cuida da lista de espera.";

const BODY_OLD = [
  "Cumprimente o cliente pelo nome.",
  "Confirme o horário pedido.",
  "Ofereça horários alternativos quando a agenda estiver cheia.",
  "Registre o retorno no funil.",
].join("\n");

const BODY_NEW = [
  "Cumprimente o cliente pelo nome.",
  "Confirme o horário pedido pela tela.",
  "Ofereça horários alternativos quando a agenda estiver cheia.",
  "Quando houver espera, ofereça a lista de espera.",
  "Registre o retorno no funil.",
].join("\n");


const MATCHER_OLD = { any_keywords: ["agendar", "remarcar", "legado"] };
const MATCHER_NEW = {
  any_keywords: ["agendar", "remarcar", "reatendimento", "lista de espera"],
};

interface NewSkillVersion {
  nome: string;
  versao_copia: string;
  versao_plataforma: string;
  plataforma_antiga: string;

  descricao_copia: string;

  descricao_plataforma: string;
  com_versao_nova: boolean;
}

interface Creds {
  org_id: string;
  users: Record<string, { id: string } | undefined>;
  skill_versao_nova?: NewSkillVersion;
}

function readCreds(): Creds {
  if (!fs.existsSync(CREDS_PATH)) {
    throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

/** A versão já existente neste escopo com esta descrição — é a chave de idempotência. */
async function versionWith(
  organizationId: string | null,
  description: string,
): Promise<string | null> {
  let query = admin
    .from("skill_versions")
    .select("id")
    .eq("name", NAME)
    .eq("description", description);
  query =
    organizationId === null
      ? query.is("organization_id", null)
      : query.eq("organization_id", organizationId);
  const { data, error } = await query
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data?.id as string | undefined) ?? null;
}

async function ensureVersion(input: {
  organizationId: string | null;
  description: string;
  body: string;
  matcher: { any_keywords: string[] };
  forkedFrom: string | null;
}): Promise<string> {
  const found = await versionWith(input.organizationId, input.description);
  if (found) return found;
  const { data, error } = await admin
    .from("skill_versions")
    .insert({
      organization_id: input.organizationId,
      name: NAME,
      description: input.description,
      body: input.body,
      matcher: input.matcher,
      forked_from_version_id: input.forkedFrom,
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}


async function movePointer(organizationId: string | null, versionId: string): Promise<void> {
  let read = admin.from("skill_pointers").select("name").eq("name", NAME);
  read =
    organizationId === null
      ? read.is("organization_id", null)
      : read.eq("organization_id", organizationId);
  const { data: existing, error } = await read.maybeSingle();
  if (error) throw error;

  if (existing) {
    let updateLocal = admin
      .from("skill_pointers")
      .update({ version_id: versionId })
      .eq("name", NAME);
    updateLocal =
      organizationId === null
        ? updateLocal.is("organization_id", null)
        : updateLocal.eq("organization_id", organizationId);
    const { error: updErr } = await updateLocal;
    if (updErr) throw updErr;
    return;
  }

  const { error: insErr } = await admin
    .from("skill_pointers")
    .insert({ organization_id: organizationId, name: NAME, version_id: versionId });
  if (insErr) throw insErr;
}


async function returnLanguageOfManager(creds: Creds): Promise<void> {
  const id = creds.users.manager?.id;
  if (!id) throw new Error(".e2e-creds.json sem o usuário `manager`");
  const { data, error: readErr } = await admin.auth.admin.getUserById(id);
  if (readErr) throw new Error(`ler o manager para devolver o idioma: ${readErr.message}`);
  const { error } = await admin.auth.admin.updateUserById(id, {
    user_metadata: { ...data.user.user_metadata, locale: null },
  });
  if (error) throw new Error(`devolver o idioma do manager: ${error.message}`);
}

async function main(): Promise<void> {
  const creds = readCreds();
  await returnLanguageOfManager(creds);
  const withoutVersionNew = process.env.E2E_SKILL_SEM_VERSAO_NOVA === "1";


  const platformOldest = await ensureVersion({
    organizationId: null,
    description: DESCRIPTION_OLDEST,
    body: BODY_OLD,
    matcher: MATCHER_OLD,
    forkedFrom: null,
  });
  const platformNew = await ensureVersion({
    organizationId: null,
    description: DESCRIPTION_NEW,
    body: BODY_NEW,
    matcher: MATCHER_NEW,
    forkedFrom: null,
  });
  await movePointer(null, platformNew);



  const originFromCopy = withoutVersionNew ? platformNew : platformOldest;
  const copy = await ensureVersion({
    organizationId: creds.org_id,
    description: withoutVersionNew ? DESCRIPTION_NEW : DESCRIPTION_OLDEST,
    body: withoutVersionNew ? BODY_NEW : BODY_OLD,
    matcher: withoutVersionNew ? MATCHER_NEW : MATCHER_OLD,
    forkedFrom: originFromCopy,
  });
  await movePointer(creds.org_id, copy);

  const block: NewSkillVersion = {
    nome: NAME,
    versao_copia: copy,
    versao_plataforma: platformNew,
    plataforma_antiga: platformOldest,
    descricao_copia: withoutVersionNew ? DESCRIPTION_NEW : DESCRIPTION_OLDEST,
    descricao_plataforma: DESCRIPTION_NEW,
    com_versao_nova: !withoutVersionNew,
  };
  const updated: Creds = { ...creds, skill_versao_nova: block };
  fs.writeFileSync(CREDS_PATH, `${JSON.stringify(updated, null, 2)}\n`);

  console.log(
    `[seed-skill-versao-nova] cópia da org ${copy} ← origem ${originFromCopy} | ` +
      `catálogo aponta para ${platformNew} (antiga: ${platformOldest})`,
  );
  console.log(
    withoutVersionNew
      ? "⚠️  CENÁRIO SEM VERSÃO NOVA (E2E_SKILL_SEM_VERSAO_NOVA=1) — a spec tem de reprovar"
      : "✅ skill do catálogo instalada com versão nova publicada no ponteiro de plataforma",
  );
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
