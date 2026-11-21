/** A conexão caiu — e alguém precisa SABER. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

import { PROVIDERS_DE_MENSAGEM } from "./capabilities";
import {
  DETALHE_NAO_RECEBE,
  PREFIXO_ENVIO_RESTRITO,
  defeitoDoNumero,
  type DefeitoDoNumero,
} from "./defeito-do-numero";
import { ehNomeDeSessaoE2E } from "./sessoes-e2e";

/** Único estado em que mensagem entra e sai. Contrato do CRM (uppercase). */
export const STATUS_SAUDAVEL = "WORKING";

/** Estados que merecem aviso. */
export const STATUS_QUE_AVISAM = ["SCAN_QR_CODE", "FAILED", "STOPPED"] as const;

/** Marca os avisos desta origem, para resolver o do canal CERTO depois. */
export const REF_KIND_SESSAO = "channel_session";

/** O transporte respondeu, e a resposta foi "sua credencial não vale". */
export const DETALHE_CREDENCIAL_RECUSADA = "credencial_recusada_pelo_transporte";

/** O NÚMERO ESTÁ DE PÉ, MAS NÃO ESTÁ INTEIRO. */
export { DETALHE_NAO_RECEBE, PREFIXO_ENVIO_RESTRITO, defeitoDoNumero, type DefeitoDoNumero };

/** O que gravar em `channel_sessions.status_reason` depois desta observação. */
export function motivoParaGravar(
  saude: SaudeObservada,
  motivoAtual: string | null | undefined,
): string | null | undefined {
  if (!saude.reachable || (saude.status ?? "").toUpperCase() !== STATUS_SAUDAVEL) return undefined;
  const defeito = defeitoDoNumero(saude.detail) ? saude.detail : null;
  if (defeito) return defeito === motivoAtual ? undefined : defeito;
  if (defeitoSegueSemMedida(saude, motivoAtual)) return undefined;
  return defeitoDoNumero(motivoAtual) ? null : undefined;
}

function avisoDoDefeito(defeito: DefeitoDoNumero, apelido: string, idioma: Idioma): AvisoDeConexao {
  const t = (texto: string) => traduzir(texto, idioma);
  if (defeito.tipo === "nao_recebe") {
    return {
      kind: "channel_number_alert",
      severity: "critical",
      title: t('The number "{apelido}" is not receiving messages').replace("{apelido}", apelido),
      body: t(
        "Meta reports that customers' messages to this number are not reaching the CRM, although it can still send. Reconnect the number in Connections. If it stays this way, the number may be linked to a different WhatsApp Business account (for example, after it was linked to a Facebook Page).",
      ),
      episodio: "NAO_RECEBE",
    };
  }
  // O porquê, pelo código da plataforma. Um literal por ramo, e não um mapa:
  // a cerca de i18n só cobra o espanhol do que consegue ler escrito.
  const motivo =
    defeito.codigo === "131042"
      ? t(
          "Meta refused messages because of a payment or eligibility issue with the WhatsApp Business account (code 131042). Check the account's payment method in WhatsApp Manager, at Meta.",
        )
      : defeito.codigo === "131031"
        ? t(
            "Meta locked the WhatsApp Business account of this number (code 131031). See the reason and request a review in WhatsApp Manager, at Meta.",
          )
        : defeito.codigo === "368"
          ? t(
              "Meta temporarily blocked sending from this number for a policy violation (code 368). See the reason in WhatsApp Manager, at Meta.",
            )
          : t("Meta is refusing messages from this number (code {codigo}).").replace("{codigo}", defeito.codigo);
  return {
    kind: "channel_number_alert",
    severity: "critical",
    title: t('Meta restricted sending from the number "{apelido}"').replace("{apelido}", apelido),
    body: `${motivo} ${t("This notice closes on its own once a message is delivered again.")}`,
    episodio: `ENVIO_RESTRITO_${defeito.codigo}`,
  };
}

/** Marca do episódio aberto por um EMPURRÃO do provedor. */
export const PREFIXO_EMPURRAO = "PUSH:";

/** Quantas observações SEGUIDAS de queda antes de acreditar nela. */
export const CONFIRMACOES_PARA_QUEDA = 2;

export interface JulgamentoDaQueda {
  /** Acreditar na queda AGORA (só então o status vai ao banco e o aviso abre). */
  confirmada: boolean;
  /** O que gravar em `consecutive_health_fails`. */
  contador: number;
}

/** Uma observação ruim confirma a queda, ou ainda é pisco? */
export function julgarQueda(saude: SaudeObservada, contadorAtual: number): JulgamentoDaQueda {
  const status = (saude.status ?? "").toUpperCase();
  const ruim = !saude.reachable || (STATUS_QUE_AVISAM as readonly string[]).includes(status);

  if (!ruim) return { confirmada: false, contador: 0 };

  // Para no teto: a sessão caída não paga um UPDATE por rodada para um número
  // que ninguém mais lê.
  const contador = Math.min(contadorAtual + 1, CONFIRMACOES_PARA_QUEDA);
  return { confirmada: contador >= CONFIRMACOES_PARA_QUEDA, contador };
}

export interface AvisoDeConexao {
  kind: "qr_rescan" | "channel_number_alert";
  severity: "warn" | "critical";
  title: string;
  body: string | null;
  /** O que grava em `escalated_status` — o episódio já escalado. */
  episodio: string;
}

export interface SaudeObservada {
  reachable: boolean;
  status: string | null;
  detail: string | null;
  defeitosSemMedida?: DefeitoDoNumero["tipo"][];
}

/**
 * O defeito gravado segue valendo porque a sonda não mediu o que o fecharia?
 * Sem isto, "não informado" contava como cura:
 */
function defeitoSegueSemMedida(saude: SaudeObservada, motivoAtual: string | null | undefined): boolean {
  const aberto = defeitoDoNumero(motivoAtual);
  return aberto !== null && (saude.defeitosSemMedida ?? []).includes(aberto.tipo);
}

/** O que foi observado merece aviso? `null` quando está tudo bem. */
export function avisoDaConexao(
  saude: SaudeObservada,
  apelido: string,
  /** Só os avisos novos do número de pé com defeito saem no idioma da organização; os de queda seguem em português. */
  idioma: Idioma = "en",
): AvisoDeConexao | null {
  if (!saude.reachable) {
    // "Não deu para perguntar" tem DOIS motivos que pedem ações opostas, e
    // tratá-los igual foi o defeito medido:
    if (saude.detail === DETALHE_CREDENCIAL_RECUSADA) {
      return {
        kind: "channel_number_alert",
        severity: "critical",
        title: `Connection "${apelido}": the WhatsApp server refused the access key`,
        body:
          "Scanning the QR won't fix it: the key the CRM uses to talk to the WhatsApp server doesn't match the one the server expects. While this lasts, no message comes in or goes out through ANY connection. Whoever looks after the server needs to check WAHA_API_KEY in the .env and recreate the WhatsApp container.",
        episodio: "CREDENCIAL_RECUSADA",
      };
    }

    // Não deu para perguntar mesmo. NÃO é o mesmo que estar caído, e o aviso
    // não pode afirmar o que não sabe:
    return {
      kind: "channel_number_alert",
      severity: "warn",
      title: `Couldn't check the connection "${apelido}"`,
      body: saude.detail,
      episodio: "UNREACHABLE",
    };
  }

  const status = (saude.status ?? "").toUpperCase();
  if (status === STATUS_SAUDAVEL) {
    // De pé, mas sem receber ou com o envio restrito: avisa sem derrubar.
    const defeito = defeitoDoNumero(saude.detail);
    return defeito ? avisoDoDefeito(defeito, apelido, idioma) : null;
  }
  if (!status) return null;
  if (!(STATUS_QUE_AVISAM as readonly string[]).includes(status)) return null;

  if (status === "SCAN_QR_CODE") {
    return {
      kind: "qr_rescan",
      severity: "critical",
      title: `WhatsApp "${apelido}" disconnected — the QR needs to be scanned again`,
      body: "Until that happens, no message comes in or goes out through this connection.",
      episodio: status,
    };
  }

  return {
    kind: "channel_number_alert",
    severity: "critical",
    title: `WhatsApp "${apelido}" down (${status})`,
    body: "No message comes in or goes out through this connection until it comes back.",
    episodio: status,
  };
}

/** O que a faixa do topo mostra: conexão caída, com nome. */
export interface ConexaoCaida {
  id: string;
  apelido: string;
  status: string;
}

/**
 * As conexões desta organização que estão fora do ar AGORA — e que QUEM PEDE
 * pode ver.
 */
export async function listarConexoesCaidas(
  cliente: SupabaseClient,
  organizationId: string,
): Promise<ConexaoCaida[]> {
  const { data } = await cliente
    .from("channel_sessions")
    .select("id, display_name, phone_number, status, waha_session_name")
    .eq("organization_id", organizationId)
    .is("archived_at", null)
    // A faixa diz "nenhuma mensagem entra nem sai por esta conexão" e leva a
    // Conexões. A linha de chamada de voz (spec 18) não é vigiada pelo cron de
    // saúde (nenhum adapter a consulta), então o `status` dela envelhece parado:
    // anunciá-la aqui seria a faixa permanente que ensina a ignorar a faixa.
    .in("provider", [...PROVIDERS_DE_MENSAGEM])
    .in("status", [...STATUS_QUE_AVISAM]);

  return (data ?? [])
    // A linha de seed do e2e (#1032) é o MESMO caso por outra porta: ninguém a
    // criou pela tela, ninguém a remove, e o `status` dela é `STOPPED` para
    // sempre — a faixa anunciaria como conexão de alguém algo que não é
    // conexão de ninguém, a mesma faixa permanente do parágrafo acima. Quem não
    // é seed passa por este filtro intacto, inclusive caído.
    .filter((s) => !ehNomeDeSessaoE2E(s.waha_session_name as string | null))
    // ─── E sessão SEM NÚMERO E SEM NOME também não (#3416) ────────────────────
    //
    // Abriu o QR, não leu, o código expirou: a linha fica `FAILED` sem nunca
    // ter tido telefone, e a faixa dizia "WhatsApp sem nome está desconectado —
    // nenhuma mensagem entra nem sai". Não entra nem sai nada porque nunca houve
    // número aqui; para quem só olha o produto no teste grátis, isso é um
    // quebrado que não quebrou.
    //
    // As DUAS réguas juntas, e a segunda veio medida no e2e
    // (`tests/e2e/atender-pelo-celular.spec.ts`, caso A-6): um canal CAÍDO com
    // apelido e sem número gravado continua sendo conexão de alguém e tem de
    // aparecer — a faixa é o único aviso dele. O que não é conexão de ninguém é
    // a linha que não tem nem número (o apelido cairia em "sem nome") nem nome.
    //
    // As duas colunas já vinham no select (é delas que sai o apelido), então o
    // filtro não custa consulta. Número é a régua principal: é o que a rota de
    // saúde de Conexões grava quando a sessão está `WORKING`
    // (`app/api/v1/channel-sessions/[id]/route.ts`, `numeroObservadoDaSessao`).
    .filter(
      (s) =>
        Boolean((s.phone_number as string | null)?.trim()) ||
        Boolean((s.display_name as string | null)?.trim()),
    )
    .map((s) => ({
    id: s.id as string,
    apelido: (s.display_name as string | null) ?? (s.phone_number as string | null) ?? "no name",
    status: (s.status as string | null) ?? "",
  }));
}

interface SessaoParaVigiar {
  id: string;
  organization_id: string;
  status: string | null;
  /** O motivo gravado, quando quem chamou o leu: é onde mora o defeito do número aberto. */
  status_reason?: string | null;
  /** O NÚMERO da conexão, quando quem chamou leu a linha. */
  phone_number?: string | null;
}

/** Escala uma vez por episódio e RESOLVE quando volta. */
export async function sincronizarSaudeDaConexao(
  admin: SupabaseClient,
  sessao: SessaoParaVigiar,
  saude: SaudeObservada,
  apelido: string,
  /** QUEM observou — e é o que decide se esta observação pode FECHAR o aviso. */
  origem: "varredura" | "empurrao" = "varredura",
  /** O idioma da organização, para os avisos que já saem traduzidos (`avisoDaConexao`). */
  idioma: Idioma = "en",
): Promise<"avisado" | "ja_avisado" | "resolvido" | "sem_mudanca"> {
  // Abre o QR e não lê: a sessão nasce `SCAN_QR_CODE` e o WAHA a derruba em
  // `FAILED` quando o código expira.
  const aviso = sessao.phone_number === null ? null : avisoDaConexao(saude, apelido, idioma);

  const { data: linha } = await admin
    .from("channel_session_health")
    .select("escalated_status")
    .eq("organization_id", sessao.organization_id)
    .eq("channel_session_id", sessao.id)
    .maybeSingle();
  const jaEscalado = (linha?.escalated_status as string | null) ?? null;

  if (!aviso) {
    if (!jaEscalado) return "sem_mudanca";
    // O episódio veio do provedor e quem está observando é a varredura: ela não
    // tem como saber se o número deixou de estar suspenso. Não fecha.
    if (origem === "varredura" && jaEscalado.startsWith(PREFIXO_EMPURRAO)) {
      return "sem_mudanca";
    }
    if (defeitoSegueSemMedida(saude, sessao.status_reason)) return "sem_mudanca";
    await admin
      .from("agent_inbox_items")
      .update({ status: "resolved" })
      .eq("organization_id", sessao.organization_id)
      .eq("ref_kind", REF_KIND_SESSAO)
      .eq("ref_id", sessao.id)
      .eq("status", "open");
    await gravarEpisodio(admin, sessao, null);
    return "resolvido";
  }

  // O episódio carrega QUEM o observou. Sem isso, a varredura não teria como
  // saber que aquele crítico veio do provedor — e voltaria a fechá-lo.
  const episodio =
    origem === "empurrao" ? `${PREFIXO_EMPURRAO}${aviso.episodio}` : aviso.episodio;

  // Mesmo episódio: já foi avisado, e repetir é ruído. Um episódio DIFERENTE
  // (caiu por QR, agora está FAILED) avisa de novo — mudou o que fazer.
  if (jaEscalado === episodio) return "ja_avisado";

  await admin.from("agent_inbox_items").insert({
    organization_id: sessao.organization_id,
    kind: aviso.kind,
    severity: aviso.severity,
    title: aviso.title,
    body: aviso.body,
    ref_kind: REF_KIND_SESSAO,
    ref_id: sessao.id,
  });
  await gravarEpisodio(admin, sessao, episodio);
  return "avisado";
}

/** A CONEXÃO FOI REMOVIDA — o aviso dela não pode ficar aberto para sempre. */
export async function resolverSaudeDaConexaoRemovida(
  admin: SupabaseClient,
  sessao: SessaoParaVigiar,
): Promise<"resolvido" | "sem_mudanca"> {
  // O supabase-js não lança em erro do PostgREST: devolve `error`.
  const { data: abertos, error: erroLeitura } = await admin
    .from("agent_inbox_items")
    .select("id")
    .eq("organization_id", sessao.organization_id)
    .eq("ref_kind", REF_KIND_SESSAO)
    .eq("ref_id", sessao.id)
    .eq("status", "open");
  if (erroLeitura) throw falhaNaEtapa("read the open notifications", erroLeitura);

  let fechou = false;

  if ((abertos ?? []).length > 0) {
    // Pelo FILTRO, e não pela lista de ids lida acima: a sessão já não existe,
    // nada mais pode abrir aviso para ela, e um `in (ids)` deixaria de fora …
    const { error } = await admin
      .from("agent_inbox_items")
      .update({ status: "resolved" })
      .eq("organization_id", sessao.organization_id)
      .eq("ref_kind", REF_KIND_SESSAO)
      .eq("ref_id", sessao.id)
      .eq("status", "open");
    if (error) throw falhaNaEtapa("resolve the open notifications", error);
    fechou = true;
  }

  const { data: linha, error: erroSaude } = await admin
    .from("channel_session_health")
    .select("escalated_status")
    .eq("organization_id", sessao.organization_id)
    .eq("channel_session_id", sessao.id)
    .maybeSingle();
  if (erroSaude) throw falhaNaEtapa("read the health episode", erroSaude);

  if (((linha?.escalated_status as string | null) ?? null) !== null) {
    const { error } = await admin
      .from("channel_session_health")
      .update({ escalated_status: null, updated_at: new Date().toISOString() })
      .eq("organization_id", sessao.organization_id)
      .eq("channel_session_id", sessao.id);
    if (error) throw falhaNaEtapa("clear the health episode", error);
    fechou = true;
  }

  return fechou ? "resolvido" : "sem_mudanca";
}

function falhaNaEtapa(etapa: string, erro: { code?: string }): Error {
  return new Error(`Failed to ${etapa} of the removed connection (code ${erro.code ?? "desconhecido"})`);
}

/**
 * A linha de saúde pode não existir ainda — `upsert` pelo par único, e não
 * `update`, porque um `update` que não acha linha não escreve nada e o dedup …
 */
async function gravarEpisodio(
  admin: SupabaseClient,
  sessao: SessaoParaVigiar,
  episodio: string | null,
): Promise<void> {
  await admin.from("channel_session_health").upsert(
    {
      organization_id: sessao.organization_id,
      channel_session_id: sessao.id,
      status: sessao.status ?? "UNKNOWN",
      escalated_status: episodio,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id,channel_session_id" },
  );
}
