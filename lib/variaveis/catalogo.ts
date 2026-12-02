
export const RESOLVEDORES = ["inbox", "campanha", "automacao", "fluxo"] as const;

export type Resolvedor = (typeof RESOLVEDORES)[number];

export const VARIAVEIS_DE_NOME_DO_CONTATO: readonly string[] = ["nome", "primeiro_nome"];

export const ARQUIVOS_DOS_RESOLVEDORES: Readonly<Record<Resolvedor, string>> = {
  inbox: "lib/inbox/template-vars.ts",
  campanha: "lib/campanhas/renderizador.ts",
  automacao: "lib/automation/template.ts",
  fluxo: "lib/channels/meta/variaveis-do-fluxo.ts",
};

export interface OrigemDoDado {
  fonte: string;
  regra: string;
}

export const GRUPOS_DE_VARIAVEL = [
  "contato",
  "campo-do-negocio",
  "campo-do-contato",
  "acao",
] as const;

export type GrupoDeVariavel = (typeof GRUPOS_DE_VARIAVEL)[number];

export const ROTULO_DO_GRUPO: Readonly<Record<GrupoDeVariavel, string>> = {
  contato: "Contact",
  "campo-do-negocio": "Deal field",
  "campo-do-contato": "Contact field",
  acao: "From the action",
};

export interface VariavelDoCatalogo {
  nome: string;
  grupo: GrupoDeVariavel;
  descricao: string;
  exemplo: string;
  origem: OrigemDoDado;
  disponivelEm: readonly Resolvedor[];
}

export const SUFIXO_DE_CURINGA = ".*";

export const RAIZES_DE_CAMPO = ["lead", "contato", "contact"] as const;

export type RaizDeCampo = (typeof RAIZES_DE_CAMPO)[number];

export const DICA_DO_CURINGA: Readonly<Record<RaizDeCampo, string>> = {
  lead: "For other deal data, write {{lead.nome_do_campo}}",
  contato: "For a contact field, write {{contato.nome_do_campo}}",
  contact: "For a contact column, write {{contact.nome_da_coluna}}",
};

export const VARIAVEIS_DO_CATALOGO: readonly VariavelDoCatalogo[] = [
  {
    nome: "nome",
    grupo: "contato",
    descricao: "Contact's name, as it appears on file",
    exemplo: "Ana Souza",
    origem: {
      fonte: "contacts.name, with contacts.display_name as fallback",
      regra:
        "Empty, whitespace only or a technical identifier (`Contato 5431@lid`) fall back to `display_name`; with neither, the variable has no value. Inbox, automation and flow read both columns via `nomeDoContato`; the campaign receives the name already frozen in the audience snapshot. The flow refuses a name without letters (a phone in place of the name) instead of greeting \"Hi +5511…\".",
    },
    disponivelEm: ["inbox", "campanha", "automacao", "fluxo"],
  },
  {
    nome: "primeiro_nome",
    grupo: "contato",
    descricao: "Only the first word of the name",
    exemplo: "Ana",
    origem: {
      fonte: "the same `nome`, cut at the first space",
      regra:
        "First word of `nome`, in all four sources. Without a name there's no first word: the variable has no value — it never falls back to the phone, which is a screen label and not a person's name.",
    },
    disponivelEm: ["inbox", "campanha", "automacao", "fluxo"],
  },
  {
    nome: "saudacao",
    grupo: "contato",
    descricao: "Good morning / Good afternoon / Good evening, at the time of sending",
    exemplo: "Good afternoon",
    origem: {
      fonte: "sending clock, in the channel's time zone (never the server's)",
      regra:
        "Before 12pm, `Bom dia`; before 6pm, `Boa tarde`; after that, `Boa noite`. It only resolves when there's a sending instant: in the campaign preview, the automation editor and the Inbox composer the token stays literal, because fixing a greeting there would teach the operator to expect that one. With the instant (#3687 took the calculation to all four screens), it comes out the same in automation, follow-up, campaign and quick reply. In the flow there's no source to choose.",
    },
    disponivelEm: ["inbox", "campanha", "automacao"],
  },
  {
    nome: "telefone",
    grupo: "contato",
    descricao: "Contact's phone, as on file",
    exemplo: "+5511999998888",
    origem: {
      fonte: "contacts.phone_number (alias `{{telefone}}`)",
      regra:
        "Alias of `contact.phone_number` in `renderTemplate`; it gives the same value as `{{contact.phone_number}}`. Only automation (and follow-up, which reuses it) has this shortcut: in the Inbox the token is literal and in the campaign it goes into `desconhecidas`.",
    },
    disponivelEm: ["automacao"],
  },
  {
    nome: "email",
    grupo: "contato",
    descricao: "Contact's email, as on file",
    exemplo: "ana@exemplo.com",
    origem: {
      fonte: "contacts.email (alias `{{email}}`)",
      regra:
        "Alias of `contact.email` in `renderTemplate`, with the same reach as the phone: only automation. In the Inbox the token is literal and in the campaign it goes into `desconhecidas`.",
    },
    disponivelEm: ["automacao"],
  },
  {
    nome: "lead.*",
    grupo: "campo-do-negocio",
    descricao:
      "DEAL path: custom field (campaign, flow) or card column (automation)",
    exemplo: "{{lead.gancho}} → “I saw you sell wedding cakes”",
    origem: {
      fonte: "crm_leads.custom_fields (jsonb) e as colunas de crm_leads",
      regra:
        "SAME TOKEN, THREE READINGS: in the campaign, `{{lead.gancho}}` and `{{lead.custom_fields.gancho}}` are the same custom field; in automation, `{{lead.gancho}}` is the COLUMN `gancho` (which doesn't exist, and comes out empty) and the custom field requires `{{lead.custom_fields.gancho}}`; in the flow, `lead_custom` reads the most recent deal's `custom_fields`. It reads only own properties (no prototype), a comma-separated list — with the option's label when the pipeline declares it (#3605) —, and object/empty/absent are MISSING in the campaign. The difference in meaning is in `SENTIDOS_DIVERGENTES`.",
    },
    disponivelEm: ["campanha", "automacao", "fluxo"],
  },
  {
    nome: "contato.*",
    grupo: "campo-do-contato",
    descricao: "CONTACT custom field, written as `{{contato.<campo>}}`",
    exemplo: "{{contato.link_previa}} → “https://<the-customer-store>/previa/ana”",
    origem: {
      fonte: "the contact's contacts.custom_fields (jsonb)",
      regra:
        "Campaign dialect: `{{contato.gancho}}` and `{{contato.custom_fields.gancho}}` are the same field. Same reading as `lead.*` over the contact's map: own property, comma-separated list, empty and absent are MISSING (the person leaves the list). In automation this root doesn't exist — there the contact's field is `{{contact.custom_fields.x}}` — and the token comes out EMPTY; in the Inbox, literal.",
    },
    disponivelEm: ["campanha"],
  },
  {
    nome: "contact.*",
    grupo: "campo-do-contato",
    descricao:
      "CONTACT path in automation: `{{contact.<coluna>}}` or `{{contact.custom_fields.<campo>}}`",
    exemplo: "{{contact.phone_number}} → “+5511999998888”",
    origem: {
      fonte: "colunas de contacts e contacts.custom_fields (jsonb)",
      regra:
        "Automation dialect (the `renderTemplate` context has the contact's whole row in `contact`). A CRM alias is never served by a field with the same name: `{{nome}}` is still the person's name, not a custom field called `nome`. The phone address book name field (the team's internal nickname) is blocked on purpose and comes out empty (PR #2439), without turning into text in the message. Outside automation it doesn't exist: in the campaign it's literal, in the Inbox it's literal.",
    },
    disponivelEm: ["automacao"],
  },
];

export function eCuringa(name: string): boolean {
  return name.endsWith(SUFIXO_DE_CURINGA);
}

export function raizDoCuringa(nameLocal: string): RaizDeCampo | null {
  if (!eCuringa(nameLocal)) return null;
  const root = nameLocal.slice(0, -SUFIXO_DE_CURINGA.length).toLowerCase();
  return (RAIZES_DE_CAMPO as readonly string[]).includes(root) ? (root as RaizDeCampo) : null;
}

export function nomesDoCatalogo(): string[] {
  return VARIAVEIS_DO_CATALOGO.map((v) => v.nome);
}

export function variavelDoCatalogo(token: string): VariavelDoCatalogo | null {
  const path = normalizarToken(token);
  if (path === "") return null;
  const exact = VARIAVEIS_DO_CATALOGO.find((v) => v.nome.toLowerCase() === path);
  if (exact) return exact;
  const rootLocal = raizDoCuringa(path);
  if (!rootLocal) return null;
  return VARIAVEIS_DO_CATALOGO.find((v) => v.nome === `${rootLocal}${SUFIXO_DE_CURINGA}`) ?? null;
}

/** `{{ Primeiro_Nome }}` → `primeiro_nome`; `contact.custom_fields.x` → `contact.*`. */
export function normalizarToken(token: string): string {
  const withoutKeys = token.trim().replace(/^\{\{/, "").replace(/\}\}$/, "").trim().toLowerCase();
  const withoutReservation = withoutKeys.split("|")[0] ?? "";
  const pathLocal = withoutReservation
    .trim()
    .replace(/^lead\.custom_fields\./, "lead.")
    .replace(/^contato\.custom_fields\./, "contato.")
    .replace(/^contact\.custom_fields\./, "contact.");
  const point = pathLocal.indexOf(".");
  if (point > 0) {
    const rootLocal2 = pathLocal.slice(0, point);
    if ((RAIZES_DE_CAMPO as readonly string[]).includes(rootLocal2)) {
      return `${rootLocal2}${SUFIXO_DE_CURINGA}`;
    }
  }
  return pathLocal;
}

export function variaveisDe(resolver: Resolvedor): string[] {
  return entradasDe(resolver).map((v) => v.nome);
}

export function entradasDe(resolver: Resolvedor): VariavelDoCatalogo[] {
  return VARIAVEIS_DO_CATALOGO.filter((v) => v.disponivelEm.includes(resolver));
}

export function exclusivasDe(resolver: Resolvedor): string[] {
  return VARIAVEIS_DO_CATALOGO.filter(
    (v) => v.disponivelEm.includes(resolver) && v.disponivelEm.length < RESOLVEDORES.length,
  ).map((v) => v.nome);
}

export interface Lacuna {
  variavel: string;
  fonte: Resolvedor;
  efeito: string;
}

export const LACUNAS_CONHECIDAS: readonly Lacuna[] = [
  {
    variavel: "saudacao",
    fonte: "fluxo",
    efeito:
      "There's no source to choose: the approved template step only offers name, first name and deal field.",
  },
  {
    variavel: "telefone",
    fonte: "inbox",
    efeito: "Literal `{{telefone}}` in the customer's message — the Inbox doesn't know the phone.",
  },
  {
    variavel: "telefone",
    fonte: "campanha",
    efeito:
      "It stays LITERAL and goes into `desconhecidas` in the preview: the operator sees `{{telefone}}` in the message before sending, but the token isn't resolved.",
  },
  {
    variavel: "telefone",
    fonte: "fluxo",
    efeito: "No equivalent source: the approved template slot doesn't accept a phone.",
  },
  {
    variavel: "email",
    fonte: "inbox",
    efeito: "Literal `{{email}}` in the customer's message — the Inbox doesn't know the email.",
  },
  {
    variavel: "email",
    fonte: "campanha",
    efeito:
      "It stays LITERAL and goes into `desconhecidas` in the preview, like the phone: the campaign only resolves what the audience snapshot carries.",
  },
  {
    variavel: "email",
    fonte: "fluxo",
    efeito: "No equivalent source: the approved template slot doesn't accept an email.",
  },
  {
    variavel: "lead.*",
    fonte: "inbox",
    efeito:
      "Literal `{{lead.gancho}}` in the message — the Inbox doesn't read the deal's custom field.",
  },
  {
    variavel: "contato.*",
    fonte: "inbox",
    efeito:
      "Literal `{{contato.gancho}}` in the message — the Inbox doesn't read the contact's custom field.",
  },
  {
    variavel: "contato.*",
    fonte: "automacao",
    efeito:
      "It comes out EMPTY: the automation context has `contact` and `lead`, not `contato`. Whoever copies the campaign syntax into an automation silently loses the value.",
  },
  {
    variavel: "contato.*",
    fonte: "fluxo",
    efeito:
      "A CONTACT field isn't a source: the flow only reads DEAL fields. Choosing it would skip the step — the limitation is recorded in #2791.",
  },
  {
    variavel: "contact.*",
    fonte: "inbox",
    efeito: "Literal `{{contact.phone_number}}` in the message — the Inbox doesn't read the contact's row.",
  },
  {
    variavel: "contact.*",
    fonte: "campanha",
    efeito:
      "Literal + `desconhecidas`: the campaign only accepts the `contato` root, so whoever writes the automation syntax sees the raw token in the preview.",
  },
  {
    variavel: "contact.*",
    fonte: "fluxo",
    efeito:
      "A CONTACT field isn't a source in the flow: `lead_custom` only reads the deal (#2791), and there's no source for `{{contact.*}}`.",
  },
];

export interface SentidoDivergente {
  variavel: string;
  sentidoPorFonte: Partial<Record<Resolvedor, string>>;
}

export const SENTIDOS_DIVERGENTES: readonly SentidoDivergente[] = [
  {
    variavel: "lead.*",
    sentidoPorFonte: {
      campanha: "deal custom field (`crm_leads.custom_fields`)",
      automacao:
        "card COLUMN (`crm_leads.<column>`, e.g. `{{lead.title}}`); a custom field only with `{{lead.custom_fields.<field>}}` or the shortcut `{{<field>}}`",
      fluxo: "custom field of the most recent deal (`lead_custom`)",
    },
  },
];

export interface VocabularioAberto {
  arquivo: string;
  dialeto: string;
  motivo: string;
}

export const VOCABULARIOS_ABERTOS: readonly VocabularioAberto[] = [
  {
    arquivo: "lib/propostas/documento/variaveis.ts",
    dialeto: "Any `{{a.b}}` path over the proposal document's data.",
    motivo:
      "The vocabulary is the proposal template, which the organization writes. No other screen resolves these names: `{{cliente.nome}}` becomes \"[to be defined]\" outside the proposal.",
  },
  {
    arquivo: "lib/leads/campos-do-funil.ts",
    dialeto:
      "Fields created by the organization: shortcut `{{<field>}}` (automation), `{{lead.<field>}}` and `{{contato.<field>}}` (campaign), `{{contact.custom_fields.<field>}}` (automation).",
    motivo:
      "The keys are created in the pipeline at runtime, with a label and list options. The catalog stores the FORM (`lead.*`, `contato.*`, `contact.*`); the list comes from `camposDoFunil` on the spot.",
  },
  {
    arquivo: "app/app/webhooks/_components/ActionConfigForm.tsx",
    dialeto:
      "Extras of the single selector: the card's title (`{{lead.title}}`) and the pipeline's fields.",
    motivo:
      "It's a screen selector, not a resolver: the catalog only has the `lead.*` wildcard, which the selector shows as a hint (it doesn't insert it), and the concrete path the screen offers comes from here.",
  },
];
