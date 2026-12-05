
import { env } from "@/lib/env";
import { valorDaInstalacao } from "@/lib/instalacao/config";
import { outputBranding } from "@/lib/branding/saida";
import { loadAuthUser, activeOrganizationWithoutGate } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  COUNTRY_NAME,
  PROVIDERS_WITH_KEYS,
  type HeadquartersCountry,
  type ProviderCountry,
} from "@/lib/ai/pontos/provedores";
import { SERVICE_PROVIDERS } from "@/lib/ai/pontos/provedores-de-servico";
import { lerAmbiente, type FonteDeAmbiente } from "@/lib/instalacao/ambiente";

export interface Operador {

  sistema: string;

  nome: string | null;

  razaoSocial: string | null;
  cnpj: string | null;

  dpoEmail: string | null;

  pais: string | null;

  politicaPropria: string | null;

  resolvido: boolean;
}


export function urlDePoliticaSegura(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text === "") return null;
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return text;
  } catch {


    return null;
  }
}


const systemOfInstallation = async (): Promise<string> => (await outputBranding(null)).nome;


const WITHOUT_SESSION = async (): Promise<Operador> => ({
  sistema: await systemOfInstallation(),
  nome: null,
  razaoSocial: null,
  cnpj: null,
  dpoEmail: (await valorDaInstalacao("LGPD_DPO_EMAIL")).valor?.trim() || null,
  politicaPropria: null,
  resolvido: false,


  pais: null,
});


export async function resolverOperador(): Promise<Operador> {
  const user = await loadAuthUser();
  if (!user) return await WITHOUT_SESSION();

  const activeOrg = await activeOrganizationWithoutGate(user);
  if (!activeOrg) return await WITHOUT_SESSION();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("organizations")
    .select("display_name, legal_name, cnpj, dpo_email, privacy_policy_url, country")
    .eq("id", activeOrg.orgId)
    .maybeSingle();



  if (error || !data) return { ...(await WITHOUT_SESSION()), sistema: await systemOfInstallation() };

  const org = data as {
    display_name: string | null;
    legal_name: string | null;
    cnpj: string | null;
    dpo_email: string | null;
    privacy_policy_url: string | null;
    country: string | null;
  };

  return {
    sistema: await systemOfInstallation(),
    nome: org.display_name?.trim() || null,
    razaoSocial: org.legal_name?.trim() || null,
    cnpj: org.cnpj?.trim() || null,

    dpoEmail:
      org.dpo_email?.trim() ||
      (await valorDaInstalacao("LGPD_DPO_EMAIL")).valor?.trim() ||
      null,
    politicaPropria: urlDePoliticaSegura(org.privacy_policy_url),
    resolvido: true,
    pais: org.country?.trim() || null,
  };
}


export function nomeDoOperador(op: Operador): string {
  return op.razaoSocial ?? op.nome ?? "the operator of this installation";
}





export const CONSULTA_DOS_PAISES_EM = "2026-11-13";


const CATALOG_OF_CLAUSE: readonly {
  id: string;
  rotulo: string;
  pais: ProviderCountry;
  sede: HeadquartersCountry | null;
  paisDeclarado: HeadquartersCountry | null;
  fonteDoPais: { url: string; consultadoEm: string } | null;
}[] = [...PROVIDERS_WITH_KEYS, ...SERVICE_PROVIDERS];
const PROVIDER_OF_CLAUSE_BY_ID = new Map(CATALOG_OF_CLAUSE.map((p) => [p.id, p]));


const NAME_IN_CONTRACT: Readonly<Record<string, string>> = { typesafe: "TypeSafe AI" };


function nameShortOfProvider(id: string, label: string): string {
  if (NAME_IN_CONTRACT[id]) return NAME_IN_CONTRACT[id];
  const cutoff = label.indexOf(" (");
  return cutoff > 0 ? label.slice(0, cutoff) : label;
}


const HEADQUARTERS_BY_FULL: Record<HeadquartersCountry, string> = {
  US: "in the United States",
  CN: "na China",
  UE: "in the European Union",
};


const REGION_IN_ROW_OF_HEADQUARTERS: Readonly<Record<string, string>> = {
  openai: "declares data residency per project, and the region depends on the operator's account",
  google: "doesn't declare the processing region",
  openrouter: "the processing region varies with each call, depending on the model",
};
const WITHOUT_RECORD_OF_REGION = "there's no declaration of the processing region recorded in the system";


function rowOfProvider(id: string): string | null {
  const provider = PROVIDER_OF_CLAUSE_BY_ID.get(id);
  if (!provider) return null;
  const name = nameShortOfProvider(provider.id, provider.rotulo);



  if (provider.paisDeclarado !== null) {
    const country = COUNTRY_NAME[provider.paisDeclarado];
    const source = provider.fonteDoPais;
    return source
      ? `${name} (${country} — provider's declaration, consulted on ${queryDate(source.consultadoEm)})`
      : `${name} (${country} — provider's declaration)`;
  }
  if (provider.sede !== null) {
    return (
      `${name} (headquarters ${HEADQUARTERS_BY_FULL[provider.sede]} — of whoever receives the content; ${REGION_IN_ROW_OF_HEADQUARTERS[provider.id] ?? WITHOUT_RECORD_OF_REGION}, see the provider's policy)`
    );
  }
  if (provider.pais === "operador") {
    return `${name} (on the operator's server)`;
  }
  return `${name} (doesn't declare the country; see the provider's policy)`;
}


export function clausulaDeTransferenciaInternacional(
  idsActiveItems: readonly string[] | null,
): string {
  if (idsActiveItems === null) {
    return (
      "It wasn't possible to confirm right now, from this installation's database, which AI providers are active; the current list is in AI Agent › Credentials. The CRM and the database are on the operator's server, in Brazil. As the controller, you must state in your policy the transfer mechanism you adopt (ANPD Resolution CD/ANPD No. 19/2024)."
    );
  }

  const activeItems = new Set(idsActiveItems);
  const ofClause = CATALOG_OF_CLAUSE.filter((p) => activeItems.has(p.id));
  const rows = ofClause
    .map((p) => rowOfProvider(p.id))
    .filter((row): row is string => row !== null);

  if (rows.length === 0) {
    return (

      "With the AI turned off, no conversation data is sent to an AI provider. The CRM and the database are on the operator's server, in Brazil. If the AI is turned on, this clause will list the providers used and their countries."
    );
  }



  const hasHeadquarters = ofClause.some((p) => p.paisDeclarado === null && p.sede !== null);

  return (

    `With the AI turned on, the content of conversations is processed by: ${rows.join(", ")}. The date accompanies the line of the provider that declared the processing country; where the line says headquarters, the country is that of the company receiving the content and the processing region should be checked in the provider's policy. ${(hasHeadquarters ? `The headquarters were checked in the catalog on ${queryDate(CONSULTA_DOS_PAISES_EM)}. ` : "")}The CRM and the database are on the operator's server, in Brazil. As the controller, you must state in your policy the transfer mechanism you adopt (ANPD Resolution CD/ANPD No. 19/2024).`
  );
}


function queryDate(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}


export async function provedoresAtivosDaInstalacao(
  db: SupabaseClient,
  environment: FonteDeAmbiente = process.env,
): Promise<string[] | null> {
  const { data, error } = await db
    .from("ai_provider_credentials")
    .select("provider")
    .eq("is_active", true)
    .not("validated_at", "is", null);
  if (error) return null;

  const activeItems = new Set<string>(
    ((data ?? []) as { provider: string }[]).map((row) => row.provider),
  );
  for (const [id, hasKey] of Object.entries(lerAmbiente(environment).chavesDeProvedor)) {
    if (hasKey) activeItems.add(id);
  }



  return CATALOG_OF_CLAUSE.map((p) => p.id).filter((id) => activeItems.has(id));
}
