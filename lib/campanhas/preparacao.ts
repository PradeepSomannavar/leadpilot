/** PREPARAR — o recorte vira uma lista de destinatários congelada. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { FILTRO_VAZIO, filtroDeAudienciaSchema, type FiltroDeAudiencia } from "./audiencia";
import type { TemplateContract } from "@/lib/channels/meta/template-contract";

import {
  buscarCandidatos,
  contatosJaEmCampanha,
  contatosQueRecusaramMarketingNaPlataforma,
} from "./consulta-de-audiencia";
import { hashDoEndereco, hashesExcluidos } from "./exclusoes";
import {
  classificarAudiencia,
  contarExclusoes,
  normalizarEmail,
  type CanalDaAudiencia,
  type CandidatoDaAudiencia,
} from "./elegibilidade";
import {
  camposDoNegocioUsados,
  resolverValoresDaCampanha,
  textoDoModeloParaAConversa,
  type VariaveisDaCampanha,
} from "./modelo";
import type { DefinicaoDoModelo } from "./modelo-da-conexao";
import { renderizar } from "./renderizador";
import type { MotivoDeExclusao } from "./tipos";

/**
 * O modelo aprovado de uma campanha oficial, já conferido
 * (`conferirModeloDaCampanha`).
 */
export interface ModeloPreparado {
  definicao: DefinicaoDoModelo;
  contrato: TemplateContract;
  variaveis: VariaveisDaCampanha;
}

export interface ResumoDoSnapshot {
  total: number;
  elegiveis: number;
  excluidos: number;
  motivos: Partial<Record<MotivoDeExclusao, number>>;
}

/** Quantas linhas vão num insert. Acima disso o payload do PostgREST fica grande demais. */
const LOTE_DE_INSERT = 500;

/** A PRÉVIA: o mesmo recorte, a mesma classificação, sem gravar nada. */
export async function preverAudiencia(
  admin: SupabaseClient,
  entrada: {
    organizationId: string;
    filtro: FiltroDeAudiencia;
    corpo: string;
    agora: Date;
    /** Campanha a ignorar na conta de "já em campanha" (a que está sendo editada). */
    campanhaId?: string;
    modelo?: ModeloPreparado;
    /**
     * Por onde a campanha fala (#3441). Omitido = WhatsApp, que é toda campanha
     * anterior ao canal de e-mail.
     */
    canal?: CanalDaAudiencia;
  },
): Promise<
  ResumoDoSnapshot & {
    /** O recorte bateu o teto de 20.000 negócios e há linha além dele (#2404). */
    truncado: boolean;
    amostra: Array<{ nome: string | null; motivo: MotivoDeExclusao | null }>;
  }
> {
  const { linhas, truncado } = await classificar(admin, entrada);
  const elegiveis = linhas.filter((l) => l.elegivel).length;
  return {
    total: linhas.length,
    elegiveis,
    excluidos: linhas.length - elegiveis,
    motivos: contarExclusoes(linhas),
    truncado,
    // Amostra curta: a tela mostra "quem" para o operador reconhecer a lista,
    // não para ele conferir 500 nomes numa página.
    amostra: linhas.slice(0, 20).map((l) => ({ nome: l.candidato.nome, motivo: l.motivo })),
  };
}

async function classificar(
  admin: SupabaseClient,
  entrada: {
    organizationId: string;
    filtro: FiltroDeAudiencia;
    corpo: string;
    agora: Date;
    campanhaId?: string;
    modelo?: ModeloPreparado;
    canal?: CanalDaAudiencia;
  },
): Promise<{
  linhas: ReturnType<typeof classificarAudiencia>;
  truncado: boolean;
  /** Os valores do modelo de cada contato elegível — só em campanha com modelo. */
  valoresDoModelo: Map<string, Record<string, string>>;
}> {
  const modelo = entrada.modelo;
  const { candidatos: lidos, truncado } = await buscarCandidatos(admin, {
    organizationId: entrada.organizationId,
    filtro: entrada.filtro,
    agora: entrada.agora,
    corpo: modelo ? "" : entrada.corpo,
    lerCamposDoNegocio: modelo ? camposDoNegocioUsados(modelo.variaveis).length > 0 : false,
  });
  // No número oficial, quem já desligou o marketing NA PLATAFORMA sai como quem
  // recusou pelo cadastro: o envio não entregaria e conta como falha do número.
  const recusaramNaPlataforma = modelo
    ? await contatosQueRecusaramMarketingNaPlataforma(admin, entrada.organizationId)
    : new Set<string>();
  const candidatos = recusaramNaPlataforma.size
    ? lidos.map((c) => (recusaramNaPlataforma.has(c.contactId) ? { ...c, recusouMarketing: true } : c))
    : lidos;
  const jaEmCampanha = await contatosJaEmCampanha(
    admin,
    entrada.organizationId,
    entrada.campanhaId,
  );
  const suprimidos = await hashesExcluidos(admin, entrada.organizationId);
  const valoresDoModelo = new Map<string, Record<string, string>>();
  return {
    linhas: classificarAudiencia(candidatos, {
      excluidosAMao: new Set(entrada.filtro.excluir_contatos),
      jaEmCampanha,
      suprimidos,
      hashDoEndereco,
      canal: entrada.canal ?? "whatsapp",
      renderizar: modelo
        ? (c: CandidatoDaAudiencia) => {
            const r = resolverValoresDaCampanha(modelo.contrato, modelo.variaveis, {
              nomeDoContato: c.nome,
              camposDoNegocio: (c.lead ?? {}) as Record<string, unknown>,
            });
            if (!r.ok) return { texto: "", faltando: r.problemas };
            valoresDoModelo.set(c.contactId, r.values);
            return { texto: textoDoModeloParaAConversa(modelo.definicao, r.values), faltando: [] };
          }
        : // A saudação NÃO é resolvida aqui: ela é da hora do envio. O token fica no
          // corpo congelado e o despacho o troca — ver `rodada.ts`.
          (c: CandidatoDaAudiencia) => {
            const r = renderizar(entrada.corpo, { nome: c.nome, lead: c.lead, contato: c.contato });
            return { texto: r.texto, faltando: r.faltando };
          },
    }),
    truncado,
    valoresDoModelo,
  };
}

/**
 * Materializa o snapshot. A campanha já tem de estar em `preparing` — quem faz a
 * transição é a rota, que é quem sabe recusar o clique repetido.
 */
export async function prepararCampanha(
  admin: SupabaseClient,
  entrada: {
    campanhaId: string;
    organizationId: string;
    filtro: unknown;
    corpo: string;
    contentVersion: number;
    agora: Date;
    modelo?: ModeloPreparado;
    /** Por onde a campanha fala (#3441); omitido = WhatsApp. */
    canal?: CanalDaAudiencia;
  },
): Promise<ResumoDoSnapshot> {
  const filtro = filtroDeAudienciaSchema.safeParse(entrada.filtro);
  if (!filtro.success) {
    throw new Error(`Invalid audience filter: ${filtro.error.issues[0]?.message ?? "no criterion"}`);
  }

  const { linhas, valoresDoModelo } = await classificar(admin, {
    organizationId: entrada.organizationId,
    filtro: filtro.data,
    corpo: entrada.corpo,
    agora: entrada.agora,
    campanhaId: entrada.campanhaId,
    ...(entrada.modelo ? { modelo: entrada.modelo } : {}),
    ...(entrada.canal ? { canal: entrada.canal } : {}),
  });

  // Reconstrução limpa: a rota só chega aqui quando nada saiu, então apagar a
  // lista anterior não apaga histórico de envio nenhum.
  const { error: erroLimpeza } = await admin
    .from("campaign_recipients")
    .delete()
    .eq("organization_id", entrada.organizationId)
    .eq("campaign_id", entrada.campanhaId);
  if (erroLimpeza) throw new Error(`preparation: cleanup — ${erroLimpeza.message}`);

  const agoraIso = entrada.agora.toISOString();
  const registros = linhas.map((l) => ({
    organization_id: entrada.organizationId,
    campaign_id: entrada.campanhaId,
    contact_id: l.candidato.contactId,
    // Endereço só de quem vai receber: o excluído não precisa dele, e guardar
    // telefone que ninguém vai usar é PII sem finalidade.
    recipient_address: l.elegivel
      ? entrada.canal === "email"
        ? normalizarEmail(l.candidato.email)
        : l.candidato.telefone
      : null,
    status: l.elegivel ? "pending" : "skipped",
    eligibility_status: l.elegivel ? "eligible" : "excluded",
    exclusion_reason: l.motivo,
    rendered_body: l.corpo,
    content_version: entrada.contentVersion,
    // Com modelo, os valores de cada variável ficam congelados aqui: é o que o
    // despacho manda, e o que a LGPD apaga junto (`fn_redigir_campanhas_do_contato_anonimizado`).
    variables: valoresDoModelo.has(l.candidato.contactId)
      ? { nome: l.candidato.nome, modelo: valoresDoModelo.get(l.candidato.contactId) }
      : { nome: l.candidato.nome },
    cancelled_at: null,
    created_at: agoraIso,
  }));

  for (let i = 0; i < registros.length; i += LOTE_DE_INSERT) {
    const { error } = await admin
      .from("campaign_recipients")
      .insert(registros.slice(i, i + LOTE_DE_INSERT));
    if (error) throw new Error(`preparation: write — ${error.message}`);
  }

  const elegiveis = linhas.filter((l) => l.elegivel).length;
  return {
    total: linhas.length,
    elegiveis,
    excluidos: linhas.length - elegiveis,
    motivos: contarExclusoes(linhas),
  };
}

/** O filtro guardado no banco, ou o vazio quando a campanha ainda não escolheu. */
export function filtroGuardado(valor: unknown): FiltroDeAudiencia {
  const r = filtroDeAudienciaSchema.safeParse(valor);
  return r.success ? r.data : FILTRO_VAZIO;
}
