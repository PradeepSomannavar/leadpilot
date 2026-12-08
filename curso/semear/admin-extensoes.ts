import { randomUUID } from "node:crypto";

import { type Context, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";
import { seed as semearExtensoes } from "./extensoes";

const DENTAL = "a9e00000-0000-4000-8000-000000000001";
const FERNANDO = { email: "fernando.costa@sorrisoleve.com.br", nome: "Fernando Costa" };
const EDITOR = "guias-clinica";
const DEFAULT = { density: "comfortable", show_description: true };
const DAY = 24 * 60;

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  await semearExtensoes(c);

  const installations = requireValue(
    await db.from("extension_installations").select("id, name").eq("publisher", EDITOR).is("removed_at", null),
    "instalações",
  ) as Array<{ id: string; name: string }>;
  const idOf = (name: string) => {
    const i = installations.find((x) => x.name === name);
    if (!i) throw new Error(`extensão ${name} não está instalada`);
    return i.id;
  };
  const script = idOf("roteiro-primeira-consulta");
  const result = idOf("retorno-de-pacientes");

  async function link(company: string, actor: string, installation: string, enabled: boolean) {
    const current = requireValue(
      await db.from("organization_extensions").select("revision").eq("organization_id", company).eq("installation_id", installation),
      "vínculo",
    ) as Array<{ revision: number }>;
    requireValue(await db.rpc("fn_extensions_configure", {
      p_actor: actor, p_organization: company, p_installation: installation, p_operation: randomUUID(),
      p_expected_revision: current[0]?.revision ?? 0, p_enabled: enabled, p_configuration: DEFAULT,
    }), `vincular ${installation} em ${company}`);
  }

  for (const id of [script, result]) {
    const v = requireValue(
      await db.from("organization_extensions").select("enabled").eq("organization_id", org).eq("installation_id", id),
      "vínculo da clínica",
    ) as Array<{ enabled: boolean }>;
    if (!v[0]) await link(org, person.helena, id, false);
  }

  const primary = requireValue(await db.from("organizations").select("created_at").eq("id", org).single(), "criação da org principal") as { created_at: string };
  const after = (min: number) => new Date(Math.min(new Date(primary.created_at).getTime() + min * 60_000, Date.now() - (10 - min) * 1000)).toISOString();
  assertNoError(await db.from("organizations").delete().eq("id", DENTAL), "apagar empresa de exemplo");
  assertNoError(await db.from("organizations").insert({
    id: DENTAL, slug: "odonto-sorriso-leve", display_name: "Odonto Sorriso Leve",
    legal_name: "Odonto Sorriso Leve Clínica Odontológica Ltda", cnpj: "23.456.789/0001-10",
    status: "active", onboarded_at: after(3.5), created_at: after(3), settings: { plan: "pro" },
  }), "empresa de exemplo");

  const r = await db.auth.admin.listUsers({ perPage: 1000 });
  if (r.error) throw new Error(`listUsers: ${r.error.message}`);
  let fernando = r.data.users.find((u) => u.email === FERNANDO.email)?.id;
  if (!fernando) {
    const newValue = await db.auth.admin.createUser({ email: FERNANDO.email, password: randomUUID(), email_confirm: true, user_metadata: { full_name: FERNANDO.nome } });
    if (newValue.error || !newValue.data.user) throw new Error(`createUser ${FERNANDO.email}: ${newValue.error?.message ?? "sem usuário"}`);
    fernando = newValue.data.user.id;
  }
  assertNoError(await db.from("user_organizations").insert({
    user_id: fernando, organization_id: DENTAL, role: "admin", invited_at: timeAgo(90 * DAY), accepted_at: timeAgo(89 * DAY),
  }), "Fernando na Odonto");

  await link(DENTAL, fernando, result, true);
  await link(DENTAL, fernando, script, false);
}
