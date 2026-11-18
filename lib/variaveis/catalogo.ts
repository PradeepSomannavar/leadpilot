/**
 * O CATÁLOGO ÚNICO DE `{{variável}}` — uma lista, sem resolvedor, sem tela.
 *
 * ═══ O DEFEITO QUE ESTE ARQUIVO ATA ════════════════════════════════════════
 *
 * Cada lugar que aceita `{{...}}` tem a sua própria lista, e a mesma frase
 * significa coisas diferentes conforme onde foi escrita. "Bom dia,
 * `{{primeiro_nome}}`" sai certa na campanha e sai ", Ana" na automação, porque
 * lá `{{saudacao}}` é chave desconhecida e vira STRING VAZIA. A tela de
 * automação oferece três botões (`{{nome}}`, `{{telefone}}`, `{{lead.title}}`)
 * enquanto o motor resolve `{{contact.*}}`, `{{email}}` e o atalho de campo do
 * negócio. Ninguém tem como saber o que vale onde sem ler cinco arquivos.
 *
 * ═══ O QUE ESTE MÓDULO É (e o que ele NÃO é) ═══════════════════════════════
 *
 * É DADO: nome, descrição em português, exemplo e — o campo que resolve a
 * dúvida — em QUAIS fontes a variável existe hoje (`disponivelEm`). Nada aqui
 * interpola, nada aqui lê banco, nada aqui decide o que a tela oferece. Quem
 * consome escolhe; a fatia do resolvedor e a do seletor vêm depois.
 *
 * `disponivelEm` responde "esta fonte tem REGRA para este nome hoje" — e só
 * isso. Não promete texto preenchido: com o dado ausente o Inbox deixa o token
 * literal, a automação devolve vazio e a campanha marca `faltando` para quem
 * chama tirar a pessoa da lista. Preservar as três diferenças é o ponto;
 * "melhorar" uma sem pedir mudaria o que chega ao cliente.
 *
 * ═══ AS FONTES CONFERIDAS (todas, não uma amostra) ═════════════════════════
 *
 *   - Resposta rápida (Inbox)   · `lib/inbox/template-vars.ts`
 *   - Campanha                  · `lib/campanhas/renderizador.ts`
 *   - Automação e follow-up     · `lib/automation/template.ts` (o follow-up de
 *     texto reaproveita o mesmo `renderTemplate`, em
 *     `lib/automation/texto-do-followup.ts`)
 *   - Modelo da Meta no fluxo   · `lib/channels/meta/variaveis-do-fluxo.ts`
 *     (dialeto posicional `{{1}}` — a tradução origem→token está no teste)
 *   - Seletor da automação      · `app/app/webhooks/_components/ActionConfigForm.tsx`
 *
 * `lib/propostas/documento/variaveis.ts` e os campos criados pela organização
 * NÃO têm lista fechada: estão em `VOCABULARIOS_ABERTOS`, com o motivo, porque
 * catálogo que finge cobrir vocabulário aberto é pior que catálogo declarado.
 * `lib/templates/midias.ts` foi medido e não interpola `{{...}}`: é o payload de
 * mídia da resposta rápida, não uma fonte de variável.
 *
 * ═══ AS LACUNAS SÃO DADO, NÃO COMENTÁRIO ══════════════════════════════════
 *
 * `LACUNAS_CONHECIDAS` lista TODO par (variável, fonte) em que a fonte não tem
 * regra, com o efeito que o operador vê. O teste de paridade compara a lista
 * com o que o catálogo implica por IGUALDADE: lacuna a mais é catálogo que
 * mente sobre a fonte; lacuna a menos é divergência que fica sem explicação.
 */

/** As fontes de `{{variável}}` conferidas contra este catálogo. */
export const RESOLVEDORES = ["inbox", "campanha", "automacao", "fluxo"] as const;

export type Resolvedor = (typeof RESOLVEDORES)[number];

/**
 * As variáveis que falam do NOME da pessoa — as que a trava de envio do Inbox
 * precisa conferir quando o contato não tem nome (#2744). Lista semântica, não
 * vocabulário de tela: vive aqui para a trava e o catálogo não divergirem.
 */
export const VARIAVEIS_DE_NOME_DO_CONTATO: readonly string[] = ["nome", "primeiro_nome"];

/** O arquivo de cada resolvedor — para o erro do teste nomear onde a variável nasceu. */
export const ARQUIVOS_DOS_RESOLVEDORES: Readonly<Record<Resolvedor, string>> = {
  inbox: "lib/inbox/template-vars.ts",
  campanha: "lib/campanhas/renderizador.ts",
  automacao: "lib/automation/template.ts",
  fluxo: "lib/channels/meta/variaveis-do-fluxo.ts",
};

/** De onde o valor sai — a coluna que o operador não vê, mas decide o resultado. */
export interface OrigemDoDado {
  /** Onde o dado mora hoje: `tabela.coluna`, jsonb do cadastro, ou o relógio. */
  fonte: string;
  /** A regra de leitura que cada resolvedor aplica — inclusive o fallback. */
  regra: string;
}

/** Os grupos em que o seletor mostra as variáveis — a ordem é a de leitura. */
export const GRUPOS_DE_VARIAVEL = [
  "contato",
  "campo-do-negocio",
  "campo-do-contato",
  "acao",
] as const;

export type GrupoDeVariavel = (typeof GRUPOS_DE_VARIAVEL)[number];

/**
 * O título de cada grupo, em português — chave do dicionário, traduzida onde vira
 * cabeçalho de lista (`SeletorDeVariavel`). É rótulo de tela, não dado.
 */
export const ROTULO_DO_GRUPO: Readonly<Record<GrupoDeVariavel, string>> = {
  contato: "Contact",
  "campo-do-negocio": "Deal field",
  "campo-do-contato": "Contact field",
  // Grupo das variáveis que a AÇÃO preenche (o `{{resumo}}` do e-mail): não são
  // variáveis de CRM e por isso não estão no catálogo.
  acao: "From the action",
};

/** Uma entrada do catálogo. Curinga (`lead.*`) termina em `.*` e cobre um mapa. */
export interface VariavelDoCatalogo {
  /** A chave literal, sem `{{` e sem `}}`. */
  nome: string;
  /** O grupo do seletor — não é vocabulário, é a organização da lista. */
  grupo: GrupoDeVariavel;
  descricao: string;
  /** Como o token fica DEPOIS de resolvido — o que o operador deve esperar ver. */
  exemplo: string;
  origem: OrigemDoDado;
  /** As fontes que hoje têm regra para este nome. */
  disponivelEm: readonly Resolvedor[];
}

/** A chave que o catálogo usa para um caminho: raiz + `.*`. */
export const SUFIXO_DE_CURINGA = ".*";

/**
 * As raízes de caminho do produto, cada uma no dialeto da fonte que a usa:
 * `lead` e `contato` (campanha, automação e fluxo), `contact` (só automação —
 * é o nome da linha de `contacts` no contexto de `renderTemplate`).
 */
export const RAIZES_DE_CAMPO = ["lead", "contato", "contact"] as const;

export type RaizDeCampo = (typeof RAIZES_DE_CAMPO)[number];

/**
 * O que o seletor mostra no lugar de um curinga. `{{lead.*}}` não é token: a
 * marcação não casa com `*` e iria LITERAL para o cliente — então o curinga não
 * é item de inserir, é DICA de como escrever o caminho. Chave do dicionário.
 */
export const DICA_DO_CURINGA: Readonly<Record<RaizDeCampo, string>> = {
  lead: "For other deal data, write {{lead.nome_do_campo}}",
  contato: "For a contact field, write {{contato.nome_do_campo}}",
  contact: "For a contact column, write {{contact.nome_da_coluna}}",
};

/**
 * O catálogo. A ORDEM é a de leitura na tela: primeiro o que toda mensagem usa,
 * depois os aliases que só a automação tem, e por último os caminhos — que não
 * são uma variável, são um mapa.
 */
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

/** Um curinga cobre um mapa inteiro (`lead.*`); o resto é chave fechada. */
export function eCuringa(nome: string): boolean {
  return nome.endsWith(SUFIXO_DE_CURINGA);
}

/** `lead.*` → `lead`; chave fechada → `null`. */
export function raizDoCuringa(nome: string): RaizDeCampo | null {
  if (!eCuringa(nome)) return null;
  const raiz = nome.slice(0, -SUFIXO_DE_CURINGA.length).toLowerCase();
  return (RAIZES_DE_CAMPO as readonly string[]).includes(raiz) ? (raiz as RaizDeCampo) : null;
}

/** Os nomes do catálogo, na ordem em que a tela os mostra. */
export function nomesDoCatalogo(): string[] {
  return VARIAVEIS_DO_CATALOGO.map((v) => v.nome);
}

/**
 * A entrada de um nome — `null` para chave desconhecida.
 *
 * Aceita o token como o operador escreveu (`{{ Primeiro_Nome }}`) e o caminho de
 * campo com ou sem `custom_fields`: é a mesma tolerância dos resolvedores, e a
 * tela não pode ser mais exigente que o motor.
 */
export function variavelDoCatalogo(token: string): VariavelDoCatalogo | null {
  const caminho = normalizarToken(token);
  if (caminho === "") return null;
  const exata = VARIAVEIS_DO_CATALOGO.find((v) => v.nome.toLowerCase() === caminho);
  if (exata) return exata;
  const raiz = raizDoCuringa(caminho);
  if (!raiz) return null;
  return VARIAVEIS_DO_CATALOGO.find((v) => v.nome === `${raiz}${SUFIXO_DE_CURINGA}`) ?? null;
}

/** `{{ Primeiro_Nome }}` → `primeiro_nome`; `contact.custom_fields.x` → `contact.*`. */
export function normalizarToken(token: string): string {
  const semChaves = token.trim().replace(/^\{\{/, "").replace(/\}\}$/, "").trim().toLowerCase();
  // A reserva (`{{nome|"aluno"}}`) é sintaxe do motor, não parte do nome.
  const semReserva = semChaves.split("|")[0] ?? "";
  const caminho = semReserva
    .trim()
    .replace(/^lead\.custom_fields\./, "lead.")
    .replace(/^contato\.custom_fields\./, "contato.")
    .replace(/^contact\.custom_fields\./, "contact.");
  const ponto = caminho.indexOf(".");
  if (ponto > 0) {
    const raiz = caminho.slice(0, ponto);
    if ((RAIZES_DE_CAMPO as readonly string[]).includes(raiz)) {
      return `${raiz}${SUFIXO_DE_CURINGA}`;
    }
  }
  return caminho;
}

/** As variáveis que UMA fonte conhece hoje, na ordem do catálogo. */
export function variaveisDe(resolvedor: Resolvedor): string[] {
  return entradasDe(resolvedor).map((v) => v.nome);
}

/**
 * As ENTRADAS que uma fonte conhece — o que o seletor de tela precisa para
 * oferecer rótulo, descrição e grupo sem uma segunda lista.
 */
export function entradasDe(resolvedor: Resolvedor): VariavelDoCatalogo[] {
  return VARIAVEIS_DO_CATALOGO.filter((v) => v.disponivelEm.includes(resolvedor));
}

/**
 * As variáveis que uma fonte conhece e ALGUMA outra não — a divergência, sem
 * escolher lado. É o que a fatia seguinte vai decidir tela por tela.
 */
export function exclusivasDe(resolvedor: Resolvedor): string[] {
  return VARIAVEIS_DO_CATALOGO.filter(
    (v) => v.disponivelEm.includes(resolvedor) && v.disponivelEm.length < RESOLVEDORES.length,
  ).map((v) => v.nome);
}

/** Uma linha da tabela de lacunas: onde a variável NÃO existe e o que acontece lá. */
export interface Lacuna {
  variavel: string;
  /** A fonte que NÃO tem regra para este nome. */
  fonte: Resolvedor;
  /** O que o operador vê nessa fonte — medido no motor, não suposto. */
  efeito: string;
}

/**
 * TODA lacuna do produto, uma por par (variável, fonte). Mantida à mão de
 * propósito: o efeito é texto para humano. O teste confere que ela é EXATAMENTE
 * o complemento de `disponivelEm` — crescer o catálogo sem atualizar aqui
 * reprova, e apagar uma linha aqui sem cobrir a fonte também.
 */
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

/** Um token que existe em mais de uma fonte com SIGNIFICADOS diferentes. */
export interface SentidoDivergente {
  variavel: string;
  /** O que o token quer dizer em cada fonte que o conhece. */
  sentidoPorFonte: Partial<Record<Resolvedor, string>>;
}

/**
 * As armadilhas de significado — o caso em que a variável EXISTE nas duas pontas
 * e devolve dados diferentes. É pior que a lacuna: a lacuna se vê (literal ou
 * vazio), o sentido trocado passa por acerto.
 */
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

/** Uma fonte cujo vocabulário NÃO é uma lista fechada — declarada, não escondida. */
export interface VocabularioAberto {
  arquivo: string;
  /** O que ele aceita hoje, em uma frase. */
  dialeto: string;
  /** Por que não cabe no catálogo como lista fechada. */
  motivo: string;
}

/**
 * O que este catálogo NÃO enumera, e por quê. São três naturezas diferentes: a
 * proposta tem vocabulário próprio; os campos personalizados são criados pela
 * organização em runtime; e o seletor da automação é TELA — o teste confere
 * cada botão dele contra o motor, mas ele não é fonte de verdade.
 */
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
