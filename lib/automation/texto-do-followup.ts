
import type pg from "pg";

import { anexarCamposDoFunil } from "./campos-do-render";
import { anexarOpcoesDoRender } from "./opcoes-do-render";
import { camposDoFunil } from "@/lib/leads/campos-do-funil";
import { fusoDaOrganizacao } from "./cron-de-data";
import { resolverVariaveis, saudacaoDaHora, type InstanteDoEnvio } from "@/lib/variaveis/resolvedor";


export function renderizarTextoDeFollowup(
  text: string,
  context: Record<string, unknown>,
  now?: InstanteDoEnvio,
): string {


  return resolverVariaveis(text, context, {
    fonte: "automacao",
    quandoVazio: "remover",
    agora: now,
  }).texto;
}


export async function contextoDoContato(
  pool: pg.Pool,
  organizationId: string,
  contactId: string,
): Promise<Record<string, unknown>> {
  const [contacts, deals, organization] = await Promise.all([
    pool.query<Record<string, unknown>>(
      `select * from contacts where organization_id = $1 and id = $2 limit 1`,
      [organizationId, contactId],
    ),
    pool.query<Record<string, unknown>>(
      `select * from crm_leads where organization_id = $1 and contact_id = $2 order by updated_at desc limit 1`,
      [organizationId, contactId],
    ),


    pool.query<{ locale: string | null; timezone: string | null }>(
      `select locale, timezone from organizations where id = $1 limit 1`,
      [organizationId],
    ),
  ]);
  const context: Record<string, unknown> = {};
  anexarOpcoesDoRender(context, {
    idioma: organization.rows[0]?.locale,
    fuso: organization.rows[0]?.timezone,
  });
  if (contacts.rows[0]) context.contact = contacts.rows[0];
  if (deals.rows[0]) context.lead = deals.rows[0];



  context.saudacao = saudacaoDaHora(
    new Date(),
    fusoDaOrganizacao(organization.rows[0]?.timezone),
  );



  const lead = deals.rows[0];
  const hasFields =
    !!lead?.custom_fields &&
    typeof lead.custom_fields === "object" &&
    Object.keys(lead.custom_fields as Record<string, unknown>).length > 0;
  if (hasFields && typeof lead?.pipeline_id === "string") {
    const { rows } = await pool.query<{ settings: Record<string, unknown> | null }>(
      `select settings from crm_pipelines where organization_id = $1 and id = $2 limit 1`,
      [organizationId, lead.pipeline_id],
    );
    anexarCamposDoFunil(context, camposDoFunil(rows[0]?.settings ?? null));
  }

  return context;
}
