import { camposDeDataDoNegocio } from "@/lib/leads/campos-do-funil";
import { chaveDoDia, diaDe, LIMITE_DO_INTERVALO } from "@/lib/kanban/calendario-do-funil";

/** As datas do funil viram itens de calendário, na Agenda (#3221). */

/** O que a camada precisa saber de um negócio. Sem contato, sem valor. */
export interface NegocioComDatas {
  id: string;
  titulo: string;
  funilId: string;
  funilNome: string;
  etapaNome: string | null;
  /** `crm_leads.custom_fields` — pode vir vazio, e é o caso normal. */
  campos: Record<string, unknown>;
}

/** Um negócio NUM dia, com o rótulo do campo que o pôs ali. */
export interface ItemDeDataDoNegocio {
  negocio: Omit<NegocioComDatas, "campos">;
  /** `YYYY-MM-DD` — o dia de calendário, nunca um instante. */
  dia: string;
  /** Os rótulos dos campos que caem NESTE dia, na ordem início → fim. */
  rotulos: string[];
}

/** A escolha de quem ligou a camada: um campo e, opcionalmente, um segundo. */
export interface EscolhaDeDatas {
  /** A chave do campo de data que marca o dia. */
  campo: string;
  /** O `label` desse campo no funil. */
  rotulo: string;
  /** A chave do segundo campo (retorno). Ausente = a camada é de PONTO. */
  campoFim?: string | null;
  /** O `label` do segundo campo. */
  rotuloFim?: string | null;
  /** O rótulo dos dias do MEIO do intervalo (#3221). Ausente = `ROTULO_DO_MEIO`. */
  rotuloMeio?: string | null;
}

/** O recorte visível na grade, em dias de calendário do fuso da organização. */
export interface JanelaDeDias {
  de: string;
  ate: string;
}

/** O rótulo dos dias do MEIO do intervalo (#3221). */
export const ROTULO_DO_MEIO = "In progress";

/** Teto de dias do MEIO por negócio. */
export const TETO_DE_DIAS_DO_MEIO_POR_NEGOCIO = LIMITE_DO_INTERVALO;

/** Um funil com os campos de data que ele declara. `campos` vazio = não entra na escolha. */
export interface FunilComDatas {
  id: string;
  nome: string;
  campos: Array<{ key: string; label: string }>;
}

/** Os funis que têm campo de data, para o seletor da camada. */
export function funisComCamposDeData(
  funis: ReadonlyArray<{
    id: string;
    nome: string;
    settings: Record<string, unknown> | null | undefined;
  }>,
): FunilComDatas[] {
  const out: FunilComDatas[] = [];
  for (const funil of funis) {
    const campos = camposDeDataDoNegocio(funil.settings).map((campo) => ({
      key: campo.key,
      label: campo.label,
    }));
    if (campos.length > 0) out.push({ id: funil.id, nome: funil.nome, campos });
  }
  return out;
}

/** O `YYYY-MM-DD` de um valor do campo — ou `null` quando ele não é data. */
export { diaDe as diaDoCampo };

/** O dia seguinte a um `YYYY-MM-DD`, no calendário puro. */
function proximoDia(dia: string): string {
  const [ano, mes, d] = dia.split("-").map(Number);
  const data = new Date(ano!, mes! - 1, d!);
  data.setDate(data.getDate() + 1);
  return chaveDoDia(data);
}

/** Os itens da camada: um por negócio por dia, dentro da janela pedida. */
export function itensDaCamada(
  negocios: readonly NegocioComDatas[],
  escolha: EscolhaDeDatas,
  janela: JanelaDeDias,
): ItemDeDataDoNegocio[] {
  const itens: ItemDeDataDoNegocio[] = [];
  const campoFim =
    escolha.campoFim && escolha.campoFim !== escolha.campo ? escolha.campoFim : null;
  const rotuloFim = escolha.rotuloFim ?? campoFim ?? "";
  // O rótulo do meio tem padrão no módulo e pode ser assinado no idioma de quem
  // lê (a rota traduz). `trim` porque rótulo em branco não é rótulo:
  const rotuloMeio = escolha.rotuloMeio?.trim() || ROTULO_DO_MEIO;

  for (const negocio of negocios) {
    const inicio = diaDe(negocio.campos?.[escolha.campo]);
    if (!inicio) continue;

    const fim = campoFim ? diaDe(negocio.campos[campoFim]) : null;
    const mesmoDia = fim !== null && fim === inicio;
    const fimVale = fim !== null && fim > inicio;

    const { campos: _campos, ...semCampos } = negocio;
    void _campos;

    if (inicio >= janela.de && inicio <= janela.ate) {
      itens.push({
        negocio: semCampos,
        dia: inicio,
        // PADRÃO CONSERVADOR (b): o dia que é início E fim leva os dois rótulos,
        // início primeiro — é a ordem em que as datas acontecem.
        rotulos: mesmoDia ? [escolha.rotulo, rotuloFim] : [escolha.rotulo],
      });
    }

    if (fimVale && fim >= janela.de && fim <= janela.ate) {
      itens.push({ negocio: semCampos, dia: fim, rotulos: [rotuloFim] });
    }

    // Estritamente entre as pontas (`dia < fim`, começando em `inicio + 1`) e
    // dentro da janela visível. `fimVale` é a MESMA guarda do fim:
    if (fimVale) {
      let dia = inicio < janela.de ? janela.de : proximoDia(inicio);
      let emitidos = 0;
      while (dia < fim && dia <= janela.ate && emitidos < TETO_DE_DIAS_DO_MEIO_POR_NEGOCIO) {
        itens.push({ negocio: semCampos, dia, rotulos: [rotuloMeio] });
        emitidos += 1;
        dia = proximoDia(dia);
      }
    }
  }

  // Ordem estável e legível: dia, título, id. Sem o id no fim, dois negócios
  // homônimos trocariam de lugar entre renders.
  return itens.sort((a, b) => {
    if (a.dia !== b.dia) return a.dia < b.dia ? -1 : 1;
    const porTitulo = a.negocio.titulo.localeCompare(b.negocio.titulo, "pt-BR");
    if (porTitulo !== 0) return porTitulo;
    return a.negocio.id < b.negocio.id ? -1 : a.negocio.id > b.negocio.id ? 1 : 0;
  });
}
