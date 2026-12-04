import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";

import { carregaRadarDeRisco } from "@/lib/leads/radar-de-risco";

const URL = "http://127.0.0.1:54321";
const SERVICE =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const ORG = "50d0a111-0000-4000-8000-00000000000a";
const ORG_B = "50d0a222-0000-4000-8000-00000000000b";
const CT = "50d0c111-0000-4000-8000-00000000000a";
const CT_B = "50d0c222-0000-4000-8000-00000000000b";

function psql(script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", "supabase_db_deskcomm-crm", "psql", "-U", "postgres", "-d", "postgres", "-tA"],
    { input: script, encoding: "utf8" },
  );
}

const clean = `
  delete from public.demandas where organization_id in ('${ORG}','${ORG_B}');
  delete from public.contacts  where id in ('${CT}','${CT_B}');
  delete from public.organizations where id in ('${ORG}','${ORG_B}');
`;

function seed(): void {
  psql(`
    ${clean}
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'sonda-radar-a', 'Sonda Radar A', 'Sonda Radar A'),
      ('${ORG_B}', 'sonda-radar-b', 'Sonda Radar B', 'Sonda Radar B');
    insert into public.contacts (id, organization_id, display_name) values
      ('${CT}', '${ORG}', 'Contato A'),
      ('${CT_B}', '${ORG_B}', 'Contato B');

    -- A1: o caso que DEVE aparecer.
    insert into public.demandas (organization_id, contact_id, origem, estado, aberta_em)
      values ('${ORG}', '${CT}', 'inbound', 'aberta', now() - interval '10 hours');
    -- A2: aberta, mas alguém já marcou o que vem — não é vazamento, é trabalho em dia.
    insert into public.demandas (organization_id, contact_id, origem, estado, aberta_em, proximo_passo, proximo_passo_em)
      values ('${ORG}', '${CT}', 'inbound', 'aberta', now() - interval '10 hours',
              'ligar amanhã', now() + interval '1 day');
    -- A3: sem próximo passo, mas ACABOU. Cobrar o que já terminou é o outro modo
    -- de errar, e enche a lista de ruído até ninguém mais olhar.
    insert into public.demandas (organization_id, contact_id, origem, estado, aberta_em, desfecho, fechada_em)
      values ('${ORG}', '${CT}', 'inbound', 'resolvida', now() - interval '20 hours',
              'resolvida', now() - interval '1 hour');
    -- B1: o vizinho. Aberta há MENOS tempo que A1 de propósito: a ordenação é
    -- \`aberta_em asc\`, então sob vazamento a lista de A continua começando por
    -- A1 e o caso do nome não vira moeda ao ar. Sabotagem cujo resultado depende
    -- de empate de timestamp não mede nada.
    insert into public.demandas (organization_id, contact_id, origem, estado, aberta_em)
      values ('${ORG_B}', '${CT_B}', 'inbound', 'aberta', now() - interval '5 hours');
  `);
}

async function main(): Promise<void> {
  seed();
  const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });

  const a = await carregaRadarDeRisco(admin, { organizationId: ORG });
  const b = await carregaRadarDeRisco(admin, { organizationId: ORG_B });

  const idsOf = new Set(a.sem_proximo_passo.map((d) => d.contact_id));
  const idsOfB = new Set(b.sem_proximo_passo.map((d) => d.contact_id));

  const cases: Array<[string, boolean, string]> = [
    ["A1 aberta sem próximo passo aparece em A", a.total_sem_proximo_passo === 1, `total=${a.total_sem_proximo_passo}`],
    [
      "a lista de A é EXATAMENTE {A1}",
      idsOf.size === 1 && idsOf.has(CT),
      [...idsOf].join(",") || "vazio",
    ],
    ["A2 com próximo passo NÃO aparece", a.total_sem_proximo_passo === 1, "senão seriam 2"],
    ["A3 fechada NÃO aparece", a.total_sem_proximo_passo === 1, "senão seriam 2"],
    ["B1 NÃO vaza para A", !idsOf.has(CT_B), [...idsOf].join(",")],
    ["e a recíproca: A não vaza para B", !idsOfB.has(CT) && b.total_sem_proximo_passo === 1, `B total=${b.total_sem_proximo_passo}`],
    ["nome do contato veio do join", a.sem_proximo_passo[0]?.contact_name === "Contato A", String(a.sem_proximo_passo[0]?.contact_name)],
    ["horas_aberta calculado", (a.sem_proximo_passo[0]?.horas_aberta ?? -1) >= 9, String(a.sem_proximo_passo[0]?.horas_aberta)],
  ];

  let failures = 0;
  for (const [name, ok, detail] of cases) {
    console.log(`${ok ? "  ok  " : "FALHA "} ${name}  (${detail})`);
    if (!ok) failures += 1;
  }

  psql(clean);
  console.log(failures === 0 ? "\nTODOS OS CASOS PASSARAM" : `\n${failures} CASO(S) FALHARAM`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  psql(clean);
  console.error(e);
  process.exit(1);
});
