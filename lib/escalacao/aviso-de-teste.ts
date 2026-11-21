/**
 * "ENVIAR AVISO DE TESTE" — a prova de que a configuração funciona, mandando de
 * verdade.
 */
import type { AvisoDb, CanalDoAviso, PacingDoAviso, TransporteDoAviso } from "./aviso-ao-suporte";
import { mascara } from "./aviso-ao-suporte";
import type { ModeloDoAviso } from "./modelo-do-aviso";
import { montarAvisoDeTeste } from "./texto-do-aviso";
import { urlPublicaUsavel } from "./url-publica";
import type { ErroDaEntregaDeAviso } from "./vocabulario-do-aviso";

/** As deps são um RECORTE de `AvisoDeps`, e o recorte é a prova. */
export interface DepsDoAvisoDeTeste {
  db: Pick<
    AvisoDb,
    "carregaCanal" | "marcaDaOrganizacao" | "destinoEhDaPropriaOrganizacao" | "carregaModeloDoAviso"
  >;
  transporte: TransporteDoAviso;
  pacing: PacingDoAviso;
  clock: () => Date;
  /** `env.NEXT_PUBLIC_APP_URL` já lido pelo chamador — este módulo não importa `env`. */
  urlPublica: string;
}

/** Por que o motivo do teste NÃO é exatamente `ErroDaEntregaDeAviso`. */
export type MotivoDoTeste = ErroDaEntregaDeAviso | "espacamento";

export type ResultadoDoAvisoDeTeste =
  | { enviado: true; destinoMascarado: string; externalId: string | null }
  | {
      enviado: false;
      codigo: MotivoDoTeste;
      /** ISO do instante em que o número volta a poder enviar, quando se sabe. */
      liberaEm?: string;
      /** A causa crua do transporte, TRUNCADA. Nunca vai para auditoria. */
      detalhe?: string;
    };

function recusa(
  codigo: MotivoDoTeste,
  extra: { liberaEm?: string; detalhe?: string } = {},
): ResultadoDoAvisoDeTeste {
  return { enviado: false, codigo, ...extra };
}

export async function enviarAvisoDeTeste(
  deps: DepsDoAvisoDeTeste,
  entrada: {
    organizationId: string;
    channelSessionId: string;
    telefone: string;
    /** A opção de responder casos por este número, como está SALVA. */
    respostaWhatsappHabilitada?: boolean;
    /**
     * O modelo aprovado SALVO na configuração (migration 9094). Só é lido quando
     * a conexão não manda texto livre — é com ele que o teste prova o caminho …
     */
    modeloId?: string | null;
    /**
     * O texto de OUTRO aviso que reusa esta mesma fila de condições — hoje, o
     * aviso de agendamento (`lib/agenda/aviso-de-agendamento.ts`).
     */
    corpo?: (marca: Awaited<ReturnType<AvisoDb["marcaDaOrganizacao"]>>) => string;
  },
): Promise<ResultadoDoAvisoDeTeste> {
  const agora = deps.clock();
  const { organizationId: orgId, channelSessionId, telefone } = entrada;

  // ── 8. O canal ───────────────────────────────────────────────────────────
  let canal: CanalDoAviso | null;
  try {
    canal = await deps.db.carregaCanal(orgId, channelSessionId);
  } catch {
    // Leitura que falhou não é canal arquivado. `indeterminado` é a resposta
    // honesta, e a frase dele diz exatamente isso a quem opera.
    return recusa("indeterminado");
  }
  if (!canal || canal.archived_at) return recusa("canal_arquivado");
  if (canal.desativado) return recusa("canal_desativado");
  // A mesma regra do motor: a conexão que só manda modelo serve com o modelo
  // aprovado escolhido, e o teste confere que ele ainda serve AGORA.
  let modelo: ModeloDoAviso | null = null;
  if (!canal.aceitaMensagemLivre) {
    if (entrada.modeloId && deps.db.carregaModeloDoAviso) {
      let avaliacao: Awaited<ReturnType<NonNullable<AvisoDb["carregaModeloDoAviso"]>>>;
      try {
        avaliacao = await deps.db.carregaModeloDoAviso(orgId, channelSessionId, entrada.modeloId);
      } catch {
        return recusa("indeterminado");
      }
      if (!avaliacao.ok && avaliacao.motivo === "indeterminado") return recusa("indeterminado");
      modelo = avaliacao.ok ? avaliacao.modelo : null;
    }
    if (!modelo) return recusa("canal_nao_aceita_aviso_livre");
  }
  // No motor, canal parado vira `retry` por até ~30 min. Aqui não:
  if (canal.status !== "WORKING") return recusa("canal_desconectado");

  // ── 9. O link precisa abrir no celular de outra pessoa ───────────────────
  if (!entrada.corpo && !urlPublicaUsavel(deps.urlPublica)) return recusa("sem_endereco_publico");

  // ── 10. O transporte desta instalação está de pé? ────────────────────────
  if (!(await deps.transporte.configurado(orgId, canal))) return recusa("transporte_ausente");

  // ── 11. Espaçamento e teto diário — o mesmo anti-ban do aviso real ───────
  const pacing = await deps.pacing.decide(orgId, channelSessionId, agora);
  if (!pacing.liberado) {
    return recusa(pacing.motivo === "teto_diario" ? "teto_diario_do_numero" : "espacamento", {
      liberaEm: pacing.liberaEm.toISOString(),
    });
  }

  // Sem ela, depois de reativar a conexão cujo número é o destino, o teste
  // mandaria para um número da própria conta e apareceria verde enquanto o …
  let destinoProprio: boolean;
  try {
    destinoProprio = await deps.db.destinoEhDaPropriaOrganizacao(orgId, telefone);
  } catch {
    return recusa("indeterminado");
  }
  if (destinoProprio) return recusa("destino_da_propria_organizacao");

  // ── 12. O destino ────────────────────────────────────────────────────────
  const to = await deps.transporte.resolveDestino(orgId, canal, telefone);
  if (!to) return recusa("destino_invalido");

  // ── 13. O texto ──────────────────────────────────────────────────────────
  const marca = await deps.db.marcaDaOrganizacao(orgId);
  const body = entrada.corpo ? entrada.corpo(marca) : montarAvisoDeTeste({
    marca: marca.nome,
    idioma: marca.idioma,
    link: `${deps.urlPublica.replace(/\/+$/, "")}/app/ai/cases`,
    respostaWhatsappHabilitada: entrada.respostaWhatsappHabilitada === true,
  });

  // ── 14. O transporte ─────────────────────────────────────────────────────
  let externalId: string | null = null;
  try {
    const resposta = modelo
      ? await deps.transporte.envia(orgId, canal, to, body, { modelo })
      : await deps.transporte.envia(orgId, canal, to, body);
    externalId = resposta.externalId;
  } catch (err) {
    const causa = err instanceof Error ? err.message : String(err);
    return recusa("falha_no_envio", { detalhe: causa.slice(0, 300) });
  }

  // Falha ABERTA, como no motor: a mensagem já está no celular de alguém, e
  // derrubar a rota depois do envio faria a pessoa clicar de novo.
  await deps.pacing.registraEnvio(orgId, channelSessionId, agora);

  // O destino volta MASCARADO. Quem clicou é admin e conhece o número, mas a
  // resposta de uma rota entra em log de proxy e fica numa aba aberta.
  return { enviado: true, destinoMascarado: mascara(telefone), externalId };
}
