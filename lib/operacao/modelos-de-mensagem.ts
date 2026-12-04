
import { ApiError } from "@/lib/api/types";
import { hidratarCamposDoFunil } from "@/lib/automation/campos-do-render";
import { MARCACAO, marcacaoDoCrm, renderTemplate } from "@/lib/automation/template";
import type { DepsDaOperacao } from "@/lib/operacao/entradas-automaticas";


export const CHAVE_DE_VALOR_MAX = 40;

export const VALOR_DE_VARIAVEL_MAX = 2000;

export const VALORES_MAX = 40;


const KEY_OF_VALUE = /^[a-z_]+$/;

export interface ModeloVisivel {
  id: string;
  titulo: string;
  corpo: string;
  atalho: string | null;

  compartilhado: boolean;

  variaveis: string[];
}

export interface OpcoesDosModelos {

  incluirPessoais?: boolean;
}

export async function listarModelosDeMensagem(
  deps: DepsDaOperacao,
  opts: OpcoesDosModelos = {},
): Promise<ModeloVisivel[]> {

  const owner = deps.actor.type === "user" ? deps.actor.id : null;
  const includePersonal = opts.incluirPessoais === true && owner !== null;

  const query = visibleTo(
    deps.supabase
      .from("message_templates")
      .select("id, title, body, shortcut, owner_user_id")
      .eq("organization_id", deps.organizationId),
    includePersonal ? owner : null,
  );



  const { data, error } = await query
    .order("ordem", { ascending: true })
    .order("updated_at", { ascending: false })
    .order("id", { ascending: true });
  if (error) throw new ApiError(500, "internal_error", undefined, deps.requestId, error.message);

  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map((t) => {
    const body = t.body as string;
    return {
      id: t.id as string,
      titulo: t.title as string,
      corpo: body,
      atalho: (t.shortcut as string | null) ?? null,
      compartilhado: t.owner_user_id === null,
      variaveis: variablesOfBody(body),
    };
  });
}


function visibleTo<C extends { or(filter: string): C; is(column: string, value: null): C }>(
  query: C,
  owner: string | null,
): C {
  return owner === null
    ? query.is("owner_user_id", null)
    : query.or(`owner_user_id.is.null,owner_user_id.eq.${owner}`);
}

export interface ModeloPreenchido {
  id: string;
  titulo: string;
  texto: string;

  lacunas: string[];
}

export interface PedidoDePreenchimento {
  templateId: string;
  contactId?: string;
  leadId?: string;

  valores?: Record<string, string>;
}


export async function preencherModeloDeMensagem(
  deps: DepsDaOperacao,
  input: PedidoDePreenchimento,
): Promise<ModeloPreenchido> {


  const { data: templateLocal, error } = await visibleTo(
    deps.supabase
      .from("message_templates")
      .select("id, title, body")
      .eq("id", input.templateId)
      .eq("organization_id", deps.organizationId),
    deps.actor.type === "user" ? deps.actor.id : null,
  ).maybeSingle();
  if (error) throw new ApiError(500, "internal_error", undefined, deps.requestId, error.message);
  if (!templateLocal) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      deps.requestId,
      "That quick reply doesn't exist here.",
    );
  }

  const context = await buildContext(deps, input);
  const body = (templateLocal as unknown as { body: string }).body;


  Object.assign(context, valuesOfIntegrator(deps, body, input.valores));

  return {
    id: (templateLocal as unknown as { id: string }).id,
    titulo: (templateLocal as unknown as { title: string }).title,
    texto: renderTemplate(body, context),
    lacunas: gapsOf(body, context),
  };
}


function valuesOfIntegrator(
  deps: DepsDaOperacao,
  body: string,
  values: Record<string, string> | undefined,
): Record<string, string> {
  const keys = Object.keys(values ?? {});
  if (keys.length === 0) return {};

  const accepted = new Set(variablesOfBody(body));
  const problems: string[] = [];

  if (keys.length > VALORES_MAX) {
    problems.push(`${keys.length} variables came in and the cap is ${VALORES_MAX}`);
  }

  for (const key of keys) {
    const value = values?.[key];
    if (!KEY_OF_VALUE.test(key) || key.length > CHAVE_DE_VALOR_MAX) {
      problems.push(
        `"${key}" doesn't work as a variable name (use lowercase letters and _, up to ${CHAVE_DE_VALOR_MAX} characters)`,
      );
      continue;
    }
    if (typeof value !== "string" || value.length > VALOR_DE_VARIAVEL_MAX) {
      problems.push(
        `the value of "${key}" must be text of up to ${VALOR_DE_VARIAVEL_MAX} characters`,
      );
      continue;
    }
    if (marcacaoDoCrm(key)) {
      problems.push(
        `"${key}" comes from the contact or the deal — send contact_id (or lead_id) instead of filling it in`,
      );
      continue;
    }
    if (!accepted.has(key)) {
      problems.push(
        accepted.size === 0
          ? `this template doesn't use any variable, so "${key}" has nowhere to go`
          : `"${key}" isn't a variable of this template (it uses: ${[...accepted].join(", ")})`,
      );
      continue;
    }
  }

  if (problems.length > 0) {
    throw new ApiError(
      422,
      "unprocessable_entity",
      undefined,
      deps.requestId,
      `Couldn't fill it in with what came in valores: ${problems.join("; ")}.`,
    );
  }
  return { ...values };
}


async function buildContext(
  deps: DepsDaOperacao,
  input: { contactId?: string; leadId?: string },
): Promise<Record<string, unknown>> {
  const context: Record<string, unknown> = {};

  let contactId = input.contactId ?? null;

  if (input.leadId) {
    const { data: lead } = await deps.supabase
      .from("crm_leads")
      .select("id, title, value_cents, currency, contact_id, pipeline_id, custom_fields")
      .eq("id", input.leadId)
      .eq("organization_id", deps.organizationId)
      .maybeSingle();
    if (lead) {
      context.lead = lead;
      contactId = contactId ?? ((lead as unknown as { contact_id: string | null }).contact_id ?? null);
    }
  }



  await hidratarCamposDoFunil(context, deps.supabase, deps.organizationId);

  if (contactId) {
    const { data: contact } = await deps.supabase
      .from("contacts")
      .select("id, name, phone_number, email, display_name")
      .eq("id", contactId)
      .eq("organization_id", deps.organizationId)
      .maybeSingle();
    if (contact) context.contact = contact;
  }

  return context;
}

/**
 * O contato dono de um negócio desta organização, ou `null` — negócio que não
 * existe aqui e negócio sem contato dão o MESMO `null`, de propósito:
 */
export async function contatoDoNegocio(
  deps: DepsDaOperacao,
  leadId: string,
): Promise<string | null> {
  const { data, error } = await deps.supabase
    .from("crm_leads")
    .select("contact_id")
    .eq("id", leadId)
    .eq("organization_id", deps.organizationId)
    .maybeSingle();
  if (error) throw new ApiError(500, "internal_error", undefined, deps.requestId, error.message);
  return (data as { contact_id: string | null } | null)?.contact_id ?? null;
}


function variablesOfBody(body: string): string[] {
  return [...new Set([...body.matchAll(MARCACAO)].map((m) => m[1]!))];
}


function gapsOf(template: string, context: Record<string, unknown>): string[] {
  const empty = new Set<string>();
  for (const m of template.matchAll(MARCACAO)) {
    const booking = m[1]!;
    // Com texto de reserva (`{{x|"aluno"}}`) o render nunca deixa a frase vazia: não é lacuna.
    if (m[2] !== undefined) continue;


    const alone = `{{${booking}}}`;
    const rendered = renderTemplate(alone, context);
    if (rendered === "" || rendered === alone) empty.add(booking);
  }
  return [...empty];
}
