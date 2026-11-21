/** A DATA DE UMA MENSAGEM no formato de quem lê — e no fuso da organização. */
import { partesNoFuso } from "@/lib/agenda/fuso";
import { fusoUtilizavel } from "@/lib/tempo/fusos";

import { IDIOMA_PADRAO } from "./idiomas";
import { REGISTRO_DE_IDIOMAS } from "./registro";
import { MODIFICADOR_DE_DATA } from "@/lib/texto/modificador-da-variavel";

/** O que o render sabe da organização que está falando com o cliente. */
export interface OpcoesDaData {
  /** `organizations.locale` — o idioma de quem LÊ a mensagem. */
  idioma: string;
  /** `organizations.timezone` (IANA) — o fuso em que o dia vira. */
  fuso: string;
}

type Campo = "dia" | "mes" | "ano";

interface OrdemDaData {
  ordem: Campo[];
  separador: string;
}

/** A ordem dos campos por idioma, medida uma vez. */
const ORDENS = new Map<string, OrdemDaData>();
const AMOSTRA = new Date(Date.UTC(2001, 1, 3));

/** O idioma que vai medir a ordem — SEMPRE um dos que o produto serve. */
function tagDoIdioma(bruto: string | null | undefined): string {
  const candidato = (bruto ?? "").trim();
  const primario = candidato.toLowerCase().split("-")[0] ?? "";
  // A régua de "o produto conhece esta língua?" é o REGISTRO, não o `Intl`:
  const conhecido =
    primario !== "" &&
    REGISTRO_DE_IDIOMAS.some((idioma) =>
      (idioma.subtagsDoNavegador as readonly string[]).includes(primario),
    );
  return conhecido ? candidato : IDIOMA_PADRAO;
}

function ordemDoIdioma(tag: string): OrdemDaData {
  const guardada = ORDENS.get(tag);
  if (guardada) return guardada;

  const partes = new Intl.DateTimeFormat(tag, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).formatToParts(AMOSTRA);

  const ordem: Campo[] = [];
  for (const parte of partes) {
    if (parte.type === "day") ordem.push("dia");
    else if (parte.type === "month") ordem.push("mes");
    else if (parte.type === "year") ordem.push("ano");
  }
  const separador = partes.find((parte) => parte.type === "literal")?.value.trim() || "/";
  // Idioma que não devolveu os três campos (calendário exótico) cai no formato
  // do produto: é melhor uma data legível em português que uma data pela metade.
  const medida: OrdemDaData =
    ordem.length === 3 ? { ordem, separador } : { ordem: ["dia", "mes", "ano"], separador: "/" };
  ORDENS.set(tag, medida);
  return medida;
}

const TOKEN_DO_CAMPO: Record<string, Campo> = {
  dd: "dia",
  mm: "mes",
  aaaa: "ano",
  yyyy: "ano",
};

/** `dd/mm/aaaa`, `aaaa-mm-dd`, `dd.mm.aaaa` — os três campos, um separador só. */
const FORMATO_EXPLICITO = /^(dd|mm|aaaa|yyyy)([/.-])(dd|mm|aaaa|yyyy)\2(dd|mm|aaaa|yyyy)$/i;

function ordemDoFormatoExplicito(bruto: string): OrdemDaData | null {
  const casado = FORMATO_EXPLICITO.exec(bruto.trim());
  if (!casado) return null;
  const ordem = [casado[1]!, casado[3]!, casado[4]!].map((token) => TOKEN_DO_CAMPO[token.toLowerCase()]!);
  // `mm/mm/aaaa` tem três campos e não é data: exige os três DIFERENTES.
  if (new Set(ordem).size !== 3) return null;
  return { ordem, separador: casado[2]! };
}

const DOIS_DIGITOS = (n: number): string => String(n).padStart(2, "0");

function montar(ano: number, mes: number, dia: number, formato: OrdemDaData): string {
  const valores: Record<Campo, string> = {
    dia: DOIS_DIGITOS(dia),
    mes: DOIS_DIGITOS(mes),
    ano: String(ano).padStart(4, "0"),
  };
  return formato.ordem.map((campo) => valores[campo]).join(formato.separador);
}

const SO_DATA = /^(\d{4})-(\d{2})-(\d{2})$/;
const COM_HORA =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;

function diasNoMes(ano: number, mes: number): number {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate();
}

function dataValida(ano: number, mes: number, dia: number): boolean {
  return mes >= 1 && mes <= 12 && dia >= 1 && dia <= diasNoMes(ano, mes);
}

/** As três partes de uma data ISO — ou `null` quando o valor não é data. */
function partesDaDataIso(valor: string, fuso: string): { ano: number; mes: number; dia: number } | null {
  const texto = valor.trim();

  const soData = SO_DATA.exec(texto);
  if (soData) {
    const [ano, mes, dia] = [Number(soData[1]), Number(soData[2]), Number(soData[3])];
    return dataValida(ano, mes, dia) ? { ano, mes, dia } : null;
  }

  const comHora = COM_HORA.exec(texto);
  if (!comHora) return null;
  const [ano, mes, dia] = [Number(comHora[1]), Number(comHora[2]), Number(comHora[3])];
  if (!dataValida(ano, mes, dia)) return null;

  const deslocamento = comHora[7];
  // Hora de parede sem fuso: quem gravou não disse de que relógio falava, e
  // adivinhar (UTC ou o da organização) mudaria o dia de metade dos registros.
  if (!deslocamento) return { ano, mes, dia };

  const instante = new Date(texto.replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00"));
  if (Number.isNaN(instante.getTime())) return { ano, mes, dia };
  const noFuso = partesNoFuso(instante, fusoUtilizavel(fuso));
  return { ano: noFuso.ano, mes: noFuso.mes, dia: noFuso.dia };
}

/** O valor com o modificador de data aplicado — ou o valor INTACTO. */
export function formatarValorComModificadorDeData(
  valor: string,
  modificador: string,
  opcoes: OpcoesDaData,
): string {
  if (!modificador.toLowerCase().startsWith(MODIFICADOR_DE_DATA)) return valor;

  const doisPontos = modificador.indexOf(":");
  const formato =
    doisPontos < 0
      ? ordemDoIdioma(tagDoIdioma(opcoes.idioma))
      : ordemDoFormatoExplicito(modificador.slice(doisPontos + 1));
  if (!formato) return valor;

  const partes = partesDaDataIso(valor, opcoes.fuso);
  if (!partes) return valor;

  return montar(partes.ano, partes.mes, partes.dia, formato);
}

