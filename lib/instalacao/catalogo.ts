/**
 * O catálogo das chaves da instalação — o que a tela mostra, em português.
 *
 * ── Por que um catálogo declarativo, e não a lista de `lib/env.ts` ───────────
 *
 * `lib/env.ts` fala com o programa; esta tela fala com uma pessoa que comprou
 * uma VPS. `RESEND_API_KEY` não diz nada a ela; "Chave do serviço de e-mail"
 * diz. Sem esta camada, o painel seria um editor de arquivo `.env` com outra
 * fonte — que é justamente o que ela não consegue usar hoje.
 *
 * ── A regra que decide o campo `controle` ────────────────────────────────────
 *
 * `edita` SÓ para chave cujo código de produção JÁ lê pelo resolvedor
 * (`valorDaInstalacao`). Enquanto o call site continuar lendo `env.X`, gravar no
 * banco não tem efeito nenhum — e um campo que aceita e ignora é PIOR que campo
 * ausente: ele mente com aparência de funcionar. Este projeto já pagou essa
 * conta uma vez, com cinco controles decorativos num PR.
 *
 * Por isso a lista de `edita` é curta de propósito e cresce junto com os call
 * sites, nunca antes deles. `tests/unit/painel-nao-promete-o-que-nao-cumpre.test.ts`
 * reprova quem adicionar `edita` sem trocar o call site.
 */

import { CHAVES_DE_CANAL_DA_INSTALACAO } from "@/lib/channels/chaves-da-instalacao";

export type GrupoDaInstalacao =
  | "email"
  | "ia"
  | "whatsapp"
  | "banco"
  | "fila"
  | "seguranca"
  | "retencao"
  | "integracao";

export type NaturezaDoValor = "segredo" | "texto" | "numero" | "liga_desliga";

/**
 * Por que uma chave NÃO é editável. O nome é o contrato: a tela mostra esta
 * razão para a pessoa, então ela precisa ser verdadeira e específica.
 */
export type MotivoDeDiagnostico =
  /** Sem ela não se alcança o banco — logo ela não pode morar nele. */
  | "de_partida"
  /** É a chave que tranca as outras; guardá-la cifrada por si mesma é circular. */
  | "chave_mestra"
  /** Fica gravada dentro do programa quando ele é montado; trocar depois não move nada. */
  | "gravada_na_montagem"
  /** O par dela vive em OUTRO contêiner: trocar aqui não bastaria. */
  | "pareada_com_conteiner"
  /** Lida quando o processo liga, e o processo que a lê não é este. */
  | "lida_no_boot_de_outro_processo";

export interface ChaveDaInstalacao {
  /** O nome da variável de ambiente — é também a chave da linha no banco. */
  readonly chave: string;
  /**
   * QUAL TELA mostra esta chave. O padrão é a tela de Credenciais
   * (`/admin/configuracao`); `"email"` a leva para `/admin/email`, ao lado do
   * servidor SMTP.
   *
   * Existe por decisão de produto (DEC-009, opção A), não por arquitetura:
   * "como o meu servidor manda e-mail" é UM assunto, e estava dividido em duas
   * telas — o servidor próprio numa, o serviço externo na outra. Quem instala
   * abria "E-mail", não achava a chave do serviço externo e concluía que ele
   * não era suportado.
   *
   * ⚠️ O que muda é o LUGAR, e só. A linha continua em `platform_config`, com a
   * mesma ação de servidor, o mesmo cofre e o mesmo catálogo: duas telas
   * mostram campos diferentes do MESMO mecanismo, e nenhuma opção aparece em
   * duas. Se um dia aparecer, o defeito não é de tela — é de catálogo.
   */
  //
  // `"cobranca"` (spec da cobrança do revendedor §10): as chaves da cobrança
  // moram em `/admin/cobranca`, e SÓ a Conexão e a Régua as escrevem — as ações
  // genéricas de configuração as recusam.
  readonly telaDona?: "credenciais" | "email" | "cobranca";
  readonly rotulo: string;
  /** O que é, para quem não programa. Uma frase. */
  readonly explicacao: string;
  readonly grupo: GrupoDaInstalacao;
  readonly natureza: NaturezaDoValor;
  readonly controle: "edita" | "diagnostico";
  /** Obrigatório quando `controle` é `diagnostico`. */
  readonly motivo?: MotivoDeDiagnostico;
  /** O que a pessoa faz para trocar, quando não dá pela tela. */
  readonly comoTrocar?: string;
}

/**
 * ── A PRIMEIRA LEVA EDITÁVEL ────────────────────────────────────────────────
 *
 * E-mail e contatos, e a escolha não é arbitrária: a doutrina de QA do projeto
 * manda testar "com os envs opcionais AUSENTES (ex.: sem `RESEND_API_KEY`) — é o
 * estado real de um primeiro deploy, e é onde moram os piores bugs de primeira
 * impressão". Ou seja: é exatamente a configuração que falta em toda instalação
 * nova e que hoje exige SSH.
 *
 * As credenciais de IA NÃO entram nesta leva, e o motivo é bom: elas já têm um
 * caminho próprio e mais rico (`ai_provider_credentials`, cifradas POR
 * ORGANIZAÇÃO, com escada de resolução). Duplicá-las aqui criaria duas respostas
 * para "qual chave vale", que é como se cria um bug que ninguém consegue depurar.
 */
/**
 * As chaves de CANAL vêm de `lib/channels/`, e não estão escritas aqui de
 * propósito: o nome delas é o nome do provider, e a doutrina `restricao-de-canal`
 * (vigiada por `pnpm lint:channels`) proíbe nomeá-lo fora daquela fronteira.
 * Este arquivo as consome como DADOS — continua sem nomear ninguém.
 */
const DE_CANAL: readonly ChaveDaInstalacao[] = CHAVES_DE_CANAL_DA_INSTALACAO.map((c) =>
  c.comoTrocar
    ? {
        chave: c.chave,
        rotulo: c.rotulo,
        explicacao: c.explicacao,
        grupo: "whatsapp" as const,
        natureza: "segredo" as const,
        controle: "diagnostico" as const,
        motivo: "pareada_com_conteiner" as const,
        comoTrocar: c.comoTrocar,
      }
    : {
        chave: c.chave,
        rotulo: c.rotulo,
        explicacao: c.explicacao,
        grupo: "whatsapp" as const,
        natureza: "segredo" as const,
        controle: "edita" as const,
      },
);

export const CATALOGO_DA_INSTALACAO: readonly ChaveDaInstalacao[] = [
  ...DE_CANAL,
  {
    chave: "RESEND_API_KEY",
    rotulo: "Email service key",
    explicacao:
      "Without it the system can't send any email — no team invites, no password recovery.",
    grupo: "email",
    natureza: "segredo",
    controle: "edita",
    // Mora na tela E-mail, ao lado do servidor próprio (DEC-009, opção A).
    telaDona: "email",
  },
  {
    chave: "RESEND_FROM_EMAIL",
    rotulo: "Address that appears as the sender",
    explicacao:
      "The email your customers see as the sender. It must be from a domain verified in the email service.",
    grupo: "email",
    natureza: "texto",
    controle: "edita",
    // Mora na tela E-mail, ao lado do servidor próprio (DEC-009, opção A).
    telaDona: "email",
  },
  {
    chave: "SUPPORT_EMAIL",
    rotulo: "E-mail de suporte",
    explicacao: "The address the system shows to users when someone needs help.",
    grupo: "email",
    natureza: "texto",
    controle: "edita",
  },
  {
    chave: "LGPD_DPO_EMAIL",
    rotulo: "Data protection officer (DPO) email",
    explicacao:
      "The contact required by LGPD for privacy requests. It appears in the legal documents.",
    grupo: "seguranca",
    natureza: "texto",
    controle: "edita",
  },

  // ── COBRANÇA DOS SEUS CLIENTES (spec cobrança do revendedor §10) ─────────
  // Moram em /admin/cobranca. A Conexão é a ÚNICA escritora do provedor e das
  // credenciais (confere a chave, registra o webhook, recusa trocar o provedor
  // de quem tem assinatura viva); a Régua, da tolerância. Os leitores
  // (`lib/cobranca/configuracao.ts`) ignoram o `.env`: só vale o que a tela gravou.
  {
    chave: "COBRANCA_PROVEDOR",
    rotulo: "Your customers' billing provider",
    explicacao:
      "How the companies in this installation pay for the subscription. It's chosen when you connect the key in Billing › Connection.",
    grupo: "integracao",
    natureza: "texto",
    controle: "edita",
    telaDona: "cobranca",
  },
  {
    chave: "COBRANCA_TOLERANCIA_DIAS",
    rotulo: "Grace days before suspending",
    explicacao:
      "How many days after the due date the company can still use the system before being suspended. From 5 to 30; the default is 7.",
    grupo: "integracao",
    natureza: "numero",
    controle: "edita",
    telaDona: "cobranca",
  },
  {
    chave: "STRIPE_SECRET_KEY",
    rotulo: "Stripe secret key",
    explicacao:
      "The key that lets the system create subscriptions and read payments in your Stripe account. Prefer the restricted key, which starts with rk_.",
    grupo: "integracao",
    natureza: "segredo",
    controle: "edita",
    telaDona: "cobranca",
  },
  {
    chave: "STRIPE_WEBHOOK_SECRET",
    rotulo: "Stripe payment notification secret",
    explicacao:
      "Confirms that a payment notification really came from Stripe. It's created automatically when you connect the key.",
    grupo: "integracao",
    natureza: "segredo",
    controle: "edita",
    telaDona: "cobranca",
  },
  {
    chave: "ASAAS_API_KEY",
    rotulo: "Asaas API key",
    explicacao:
      "The key that lets the system create subscriptions and read payments in your Asaas account. Start with the sandbox one, which starts with $aact_hmlg_.",
    grupo: "integracao",
    natureza: "segredo",
    controle: "edita",
    telaDona: "cobranca",
  },
  {
    chave: "ASAAS_WEBHOOK_TOKEN",
    rotulo: "Asaas payment notification token",
    explicacao:
      "Confirms that a payment notification really came from Asaas. It's created when you connect the key; if Asaas asks for the notification to be registered manually, the screen shows the token only once.",
    grupo: "integracao",
    natureza: "segredo",
    controle: "edita",
    telaDona: "cobranca",
  },

  // ── DIAGNÓSTICO: de partida ───────────────────────────────────────────────
  {
    chave: "NEXT_PUBLIC_SUPABASE_URL",
    rotulo: "Database address",
    explicacao: "Where all your data lives.",
    grupo: "banco",
    natureza: "texto",
    controle: "diagnostico",
    motivo: "de_partida",
    comoTrocar:
      "This is the database's front door: the system needs it to read anything, including this screen. Storing it in the database would be like locking the key inside the safe. It's changed in the server's installation file.",
  },
  {
    chave: "SUPABASE_SERVICE_ROLE_KEY",
    rotulo: "Database admin password",
    explicacao: "The credential that gives the system full access to the data.",
    grupo: "banco",
    natureza: "segredo",
    controle: "diagnostico",
    motivo: "de_partida",
    comoTrocar:
      "Without it the system can't read the database — not even this screen. It's changed in the server's installation file.",
  },

  // ── DIAGNÓSTICO: pareada com outro contêiner ──────────────────────────────
  {
    chave: "UPSTASH_REDIS_REST_TOKEN",
    rotulo: "Task queue password",
    explicacao: "Protects the queue that controls the pace of sending and prevents your number from being blocked.",
    grupo: "fila",
    natureza: "segredo",
    controle: "diagnostico",
    motivo: "pareada_com_conteiner",
    comoTrocar: "Its pair lives in the queue program. They're changed together, in the installation file.",
  },
  {
    chave: "INTERNAL_SECRET",
    rotulo: "Automatic tasks password",
    explicacao:
      "Protects the routines that run on their own — follow-up chasing, cleanup, checks.",
    grupo: "seguranca",
    natureza: "segredo",
    controle: "diagnostico",
    motivo: "pareada_com_conteiner",
    comoTrocar:
      "The scheduler is a separate program that receives this password when it starts and doesn't query the database. Changing it here wouldn't change the scheduler. The change is made in the installation file.",
  },

  // ── DIAGNÓSTICO: chave-mestra ─────────────────────────────────────────────
  {
    chave: "AI_CRED_AES_KEY",
    rotulo: "Key that locks the credentials",
    explicacao:
      "It's what the system uses to scramble stored passwords — including the ones you type on this screen.",
    grupo: "seguranca",
    natureza: "segredo",
    controle: "diagnostico",
    motivo: "chave_mestra",
    comoTrocar:
      "This is the key to the safe. Storing it inside the safe itself wouldn't protect anything — which is why it stays in the server's file, outside the database: that way, a leaked database backup doesn't open anything. If you lose it, the stored passwords don't come back.",
  },
  {
    chave: "LGPD_SIGNING_KEY",
    rotulo: "Key that signs the privacy documents",
    explicacao: "Digitally signs the data reports that LGPD requires to be delivered.",
    grupo: "seguranca",
    natureza: "segredo",
    controle: "diagnostico",
    motivo: "chave_mestra",
    comoTrocar:
      "It's a signing key, not a setting: changing it invalidates verification of documents already signed. It stays in the installation file.",
  },

  // ── DIAGNÓSTICO: lida no boot de outro processo ───────────────────────────
  {
    chave: "AGENT_DISPATCH_CONSUMER",
    rotulo: "AI conversation distribution mode",
    explicacao: "Decides how the background program picks up conversations to reply to.",
    grupo: "ia",
    natureza: "texto",
    controle: "diagnostico",
    motivo: "lida_no_boot_de_outro_processo",
    comoTrocar:
      "Whoever reads this option is the background program, only once, when it starts — and it doesn't ask the database. Showing a field here would give the impression it changed, without changing anything. The change is made in the installation file, followed by a restart.",
  },
] as const;

export function chavesDoGrupo(grupo: GrupoDaInstalacao): readonly ChaveDaInstalacao[] {
  return CATALOGO_DA_INSTALACAO.filter((c) => c.grupo === grupo);
}

export function chavesEditaveis(): readonly ChaveDaInstalacao[] {
  return CATALOGO_DA_INSTALACAO.filter((c) => c.controle === "edita");
}

export function acharChave(chave: string): ChaveDaInstalacao | undefined {
  return CATALOGO_DA_INSTALACAO.find((c) => c.chave === chave);
}
