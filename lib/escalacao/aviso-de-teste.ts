
import type { AvisoDb, CanalDoAviso, PacingDoAviso, TransporteDoAviso } from "./aviso-ao-suporte";
import { mascara } from "./aviso-ao-suporte";
import type { ModeloDoAviso } from "./modelo-do-aviso";
import { montarAvisoDeTeste } from "./texto-do-aviso";
import { urlPublicaUsavel } from "./url-publica";
import type { ErroDaEntregaDeAviso } from "./vocabulario-do-aviso";


export interface DepsDoAvisoDeTeste {
  db: Pick<
    AvisoDb,
    "carregaCanal" | "marcaDaOrganizacao" | "destinoEhDaPropriaOrganizacao" | "carregaModeloDoAviso"
  >;
  transporte: TransporteDoAviso;
  pacing: PacingDoAviso;
  clock: () => Date;

  urlPublica: string;
}


export type MotivoDoTeste = ErroDaEntregaDeAviso | "espacamento";

export type ResultadoDoAvisoDeTeste =
  | { enviado: true; destinoMascarado: string; externalId: string | null }
  | {
      enviado: false;
      codigo: MotivoDoTeste;

      liberaEm?: string;

      detalhe?: string;
    };

function rejection(
  code: MotivoDoTeste,
  extra: { liberaEm?: string; detalhe?: string } = {},
): ResultadoDoAvisoDeTeste {
  return { enviado: false, codigo: code, ...extra };
}

export async function enviarAvisoDeTeste(
  deps: DepsDoAvisoDeTeste,
  input: {
    organizationId: string;
    channelSessionId: string;
    telefone: string;

    respostaWhatsappHabilitada?: boolean;

    modeloId?: string | null;

    corpo?: (mark: Awaited<ReturnType<AvisoDb["marcaDaOrganizacao"]>>) => string;
  },
): Promise<ResultadoDoAvisoDeTeste> {
  const now = deps.clock();
  const { organizationId: orgId, channelSessionId, telefone: phone } = input;


  let channel: CanalDoAviso | null;
  try {
    channel = await deps.db.carregaCanal(orgId, channelSessionId);
  } catch {


    return rejection("indeterminado");
  }
  if (!channel || channel.archived_at) return rejection("canal_arquivado");
  if (channel.desativado) return rejection("canal_desativado");


  let model: ModeloDoAviso | null = null;
  if (!channel.aceitaMensagemLivre) {
    if (input.modeloId && deps.db.carregaModeloDoAviso) {
      let evaluation: Awaited<ReturnType<NonNullable<AvisoDb["carregaModeloDoAviso"]>>>;
      try {
        evaluation = await deps.db.carregaModeloDoAviso(orgId, channelSessionId, input.modeloId);
      } catch {
        return rejection("indeterminado");
      }
      if (!evaluation.ok && evaluation.motivo === "indeterminado") return rejection("indeterminado");
      model = evaluation.ok ? evaluation.modelo : null;
    }
    if (!model) return rejection("canal_nao_aceita_aviso_livre");
  }

  if (channel.status !== "WORKING") return rejection("canal_desconectado");


  if (!input.corpo && !urlPublicaUsavel(deps.urlPublica)) return rejection("sem_endereco_publico");


  if (!(await deps.transporte.configurado(orgId, channel))) return rejection("transporte_ausente");

  // ── 11. Espaçamento e teto diário — o mesmo anti-ban do aviso real ───────
  const pacing = await deps.pacing.decide(orgId, channelSessionId, now);
  if (!pacing.liberado) {
    return rejection(pacing.motivo === "teto_diario" ? "teto_diario_do_numero" : "espacamento", {
      liberaEm: pacing.liberaEm.toISOString(),
    });
  }



  let destinationOwn: boolean;
  try {
    destinationOwn = await deps.db.destinoEhDaPropriaOrganizacao(orgId, phone);
  } catch {
    return rejection("indeterminado");
  }
  if (destinationOwn) return rejection("destino_da_propria_organizacao");

  // ── 12. O destino ────────────────────────────────────────────────────────
  const to = await deps.transporte.resolveDestino(orgId, channel, phone);
  if (!to) return rejection("destino_invalido");


  const markLocal = await deps.db.marcaDaOrganizacao(orgId);
  const body = input.corpo ? input.corpo(markLocal) : montarAvisoDeTeste({
    marca: markLocal.nome,
    idioma: markLocal.idioma,
    link: `${deps.urlPublica.replace(/\/+$/, "")}/app/ai/cases`,
    respostaWhatsappHabilitada: input.respostaWhatsappHabilitada === true,
  });


  let externalId: string | null = null;
  try {
    const reply = model
      ? await deps.transporte.envia(orgId, channel, to, body, { modelo: model })
      : await deps.transporte.envia(orgId, channel, to, body);
    externalId = reply.externalId;
  } catch (err) {
    const cause = err instanceof Error ? err.message : String(err);
    return rejection("falha_no_envio", { detalhe: cause.slice(0, 300) });
  }



  await deps.pacing.registraEnvio(orgId, channelSessionId, now);



  return { enviado: true, destinoMascarado: mascara(phone), externalId };
}
