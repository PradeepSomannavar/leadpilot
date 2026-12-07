import { type Context, requireValue, assertNoError } from "../semear-demonstracao";

const ORG = {
  odonto: "a9100000-0000-4000-8000-000000000001",
  fisio: "a9100000-0000-4000-8000-000000000002",
};

const PEOPLE: Array<{ email: string; nome: string; vinculos: Array<{ org: string; role: string; revogado?: boolean }> }> = [
  { email: "fernando.costa@sorrisoleve.com.br", nome: "Fernando Costa", vinculos: [{ org: ORG.odonto, role: "admin" }] },
  { email: "juliana.martins@sorrisoleve.com.br", nome: "Juliana Martins", vinculos: [{ org: ORG.odonto, role: "agent" }] },
  { email: "patricia.nogueira@fisiovida.com.br", nome: "Patrícia Nogueira", vinculos: [{ org: ORG.fisio, role: "admin" }] },
  { email: "rafael.torres@fisiovida.com.br", nome: "Rafael Torres", vinculos: [{ org: ORG.fisio, role: "agent", revogado: true }] },
  { email: "marina.lopes@consultoriasaude.com.br", nome: "Marina Lopes", vinculos: [{ org: ORG.fisio, role: "manager" }, { org: ORG.odonto, role: "viewer" }] },
];

export async function seed(c: Context) {
  const { db } = c;
  const primary = requireValue(await db.from("organizations").select("created_at").eq("id", c.org).single(), "criação da org principal") as { created_at: string };
  const after = (min: number) => new Date(Math.min(new Date(primary.created_at).getTime() + min * 60_000, Date.now() - (10 - min) * 1000)).toISOString();

  assertNoError(await db.from("organizations").delete().in("id", Object.values(ORG)), "apagar empresas de exemplo");
  assertNoError(
    await db.from("organizations").insert([
      {
        id: ORG.odonto, slug: "odonto-sorriso-leve", display_name: "Odonto Sorriso Leve",
        legal_name: "Odonto Sorriso Leve Clínica Odontológica Ltda", cnpj: "23.456.789/0001-10",
        status: "active", onboarded_at: after(3.5), created_at: after(3), settings: { plan: "pro" },
      },
      {
        id: ORG.fisio, slug: "fisiovida-reabilitacao", display_name: "FisioVida Reabilitação",
        legal_name: "FisioVida Fisioterapia e Reabilitação Ltda", cnpj: "34.567.890/0001-21",
        status: "active", onboarded_at: after(4.5), created_at: after(4), settings: { plan: "standard" },
      },
    ]),
    "empresas de exemplo",
  );

  const r = await db.auth.admin.listUsers({ perPage: 1000 });
  if (r.error) throw new Error(`listUsers: ${r.error.message}`);
  const links = [];
  for (const p of PEOPLE) {
    let id = r.data.users.find((u) => u.email === p.email)?.id;
    if (!id) {
      const newValue = await db.auth.admin.createUser({ email: p.email, password: crypto.randomUUID(), email_confirm: true, user_metadata: { full_name: p.nome } });
      if (newValue.error || !newValue.data.user) throw new Error(`createUser ${p.email}: ${newValue.error?.message ?? "sem usuário"}`);
      id = newValue.data.user.id;
    }
    for (const { org, role, revogado: revoked } of p.vinculos) {
      links.push({
        user_id: id, organization_id: org, role,
        invited_at: new Date().toISOString(), accepted_at: new Date().toISOString(),
        revoked_at: revoked ? new Date().toISOString() : null,
      });
    }
  }
  assertNoError(await db.from("user_organizations").insert(links), "equipes das empresas de exemplo");
}
