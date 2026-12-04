import type pg from "pg";

import { aplicarLinks, normalizarLink, type LinksDoContato } from "@/lib/leads/links-de-contato";
import { DOMINIOS_DE_REDE, ehAgregador, hostDeSite } from "./site-classify";
import type { Prospect } from "./schema";

export type DadosDeLinkDoCandidato =
  | Partial<Pick<Prospect, "website" | "socials" | "maps_url">>
  | null
  | undefined;

type TypeOfNetwork = (typeof DOMINIOS_DE_REDE)[number][1];

function networkOfHost(host: string): TypeOfNetwork | null {
  for (const [domain, network] of DOMINIOS_DE_REDE) {
    if (host === domain || host.endsWith(`.${domain}`)) return network;
  }
  return null;
}

export function linksDoCandidato(data: DadosDeLinkDoCandidato): LinksDoContato {
  const links: LinksDoContato = {};

  const socialsRaw: unknown = data?.socials;
  const socials: unknown[] = Array.isArray(socialsRaw) ? socialsRaw : [];
  for (const raw of socials) {
    const href = normalizarLink(typeof raw === "string" ? raw : null);
    const host = hostDeSite(href);
    const networkLocal = host ? networkOfHost(host) : null;
    if (href && networkLocal && !links[networkLocal]) links[networkLocal] = href;
  }

  const site = normalizarLink(data?.website);
  const hostOfSite = hostDeSite(site);
  if (site && hostOfSite) {
    const networkLocal2 = networkOfHost(hostOfSite);
    if (networkLocal2) {
      if (!links[networkLocal2]) links[networkLocal2] = site;
    } else if (ehAgregador(site)) {
      links.outro = site;
    } else {
      links.site = site;
    }
  }

  const maps = normalizarLink(data?.maps_url);
  if (maps) links.google_meu_negocio = maps;

  return links;
}

export async function completarLinksDoContato(
  db: pg.PoolClient,
  org: string,
  contactId: string,
  links: LinksDoContato,
): Promise<boolean> {
  const newLocal = aplicarLinks({}, links);
  const keysLocal = Object.keys(newLocal);
  if (keysLocal.length === 0) return false;
  const result = await db.query(
    `update public.contacts
        set custom_fields = $3::jsonb || coalesce(custom_fields, '{}'::jsonb), updated_at = now()
      where organization_id = $1 and id = $2
        and not is_anonymized and is_merged_into is null
        and not (coalesce(custom_fields, '{}'::jsonb) ?& $4::text[])`,
    [org, contactId, JSON.stringify(newLocal), keysLocal],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function contatoPrecisaDeLinks(
  db: pg.PoolClient,
  org: string,
  contactId: string,
  links: LinksDoContato,
): Promise<boolean> {
  const keysLocal2 = Object.keys(aplicarLinks({}, links));
  if (keysLocal2.length === 0) return false;
  const result = await db.query(
    `select 1 from public.contacts
      where organization_id = $1 and id = $2
        and not is_anonymized and is_merged_into is null
        and not (coalesce(custom_fields, '{}'::jsonb) ?& $3::text[])`,
    [org, contactId, keysLocal2],
  );
  return result.rows.length > 0;
}
