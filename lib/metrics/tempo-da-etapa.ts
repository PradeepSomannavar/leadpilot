/** Tempo NA ETAPA dos relatórios (issue #2032) — a conta, sem rota nem tela. */

/**
 * Qual das duas colunas deu a âncora. Viaja no resultado para o relatório
 * poder mostrar a amostra — número medido sobre reserva não é o mesmo número …
 */
export type FonteDaAncora = "stage_changed_at" | "created_at";

/** O recorte de `crm_leads` que a medição lê — e o ÚNICO que ela lê. */
export interface LeadEmMedicao {
  stage_id: string | null;
  stage_changed_at: string | null;
  created_at: string;
  /** Aceito para a linha chegar inteira; nunca lido por este módulo. */
  last_activity_at?: string | null;
}

/** Uma etapa do relatório: quantidade, tempo e a origem das duas medidas. */
export interface EtapaMedida {
  /** `crm_stages.id`; `null` agrupa os negócios sem etapa. */
  stageId: string | null;
  /** Negócios atualmente nesta etapa. */
  quantidade: number;
  /** Média de horas na etapa; `null` só se a etapa não tiver ninguém. */
  horasMedia: number | null;
  /** Mediana de horas — a média puxada por um preso há meses não a substitui. */
  horasMediana: number | null;
  /** Amostra à vista: quantos medem por carimbo e quantos por reserva. */
  comCarimbo: number;
  semCarimbo: number;
}

/**
 * De qual coluna veio a âncora deste lead. `created_at` aqui significa dado
 * legado sem carimbo — não é um caminho de primeira escolha, é a reserva.
 */
export function fonteDaAncora(lead: LeadEmMedicao): FonteDaAncora {
  return lead.stage_changed_at ? "stage_changed_at" : "created_at";
}

/** A data da entrada na etapa atual: carimbo, com `created_at` de reserva. */
export function entradaNaEtapa(lead: LeadEmMedicao): string {
  return lead.stage_changed_at ?? lead.created_at;
}

/**
 * Horas desde a entrada na etapa, arredondadas a zero: um carimbo no futuro
 * (relógio dessincronizado, escrita adiantada) devolve 0, nunca idade negativa. …
 */
export function horasNaEtapa(lead: LeadEmMedicao, agora: Date): number {
  const ancora = new Date(entradaNaEtapa(lead)).getTime();
  if (Number.isNaN(ancora)) return 0;
  return Math.max(0, (agora.getTime() - ancora) / 3_600_000);
}

/**
 * Agrupa por `stage_id`, na ordem de primeira aparição: quantidade e tempo de
 * cada etapa, com `comCarimbo`/`semCarimbo` para o relatório dizer sobre quantos …
 */
export function agregarPorEtapa(
  leads: readonly LeadEmMedicao[],
  agora: Date,
): EtapaMedida[] {
  const grupos = new Map<string | null, number[]>();
  const fontes = new Map<string | null, { comCarimbo: number; semCarimbo: number }>();

  for (const lead of leads) {
    const horas = horasNaEtapa(lead, agora);
    const lista = grupos.get(lead.stage_id);
    if (lista) lista.push(horas);
    else grupos.set(lead.stage_id, [horas]);

    const fonte = fontes.get(lead.stage_id) ?? { comCarimbo: 0, semCarimbo: 0 };
    if (lead.stage_changed_at) fonte.comCarimbo += 1;
    else fonte.semCarimbo += 1;
    fontes.set(lead.stage_id, fonte);
  }

  return [...grupos.entries()].map(([stageId, horas]) => {
    // O grupo nasceu nesta mesma varredura, então a contagem de fontes existe —
    // o `??` é para satisfazer o tipo, não um caso que os dados alcançem.
    const fonte = fontes.get(stageId) ?? { comCarimbo: 0, semCarimbo: 0 };
    return {
      stageId,
      quantidade: horas.length,
      horasMedia: media(horas),
      horasMediana: mediana(horas),
      comCarimbo: fonte.comCarimbo,
      semCarimbo: fonte.semCarimbo,
    };
  });
}

function media(valores: readonly number[]): number | null {
  if (valores.length === 0) return null;
  return valores.reduce((soma, v) => soma + v, 0) / valores.length;
}

/** Mediana clássica: com quantidade par, a média dos dois do meio. */
function mediana(valores: readonly number[]): number | null {
  if (valores.length === 0) return null;
  const ordenado = [...valores].sort((a, b) => a - b);
  const meio = Math.floor(ordenado.length / 2);
  // `slice` em vez de índice: com `noUncheckedIndexedAccess` ligado, `ordenado[meio]`
  // é `number | undefined` e a matemática passaria a negociar com o compilador.
  const doMeio = ordenado.slice(ordenado.length % 2 === 0 ? meio - 1 : meio, meio + 1);
  return doMeio.reduce((soma, v) => soma + v, 0) / doMeio.length;
}
