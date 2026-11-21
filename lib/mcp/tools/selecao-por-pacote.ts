/** A regra de quais capacidades um pacote liga e desliga. */
import { entraPorPacote, type ToolBundle, type ToolRisk } from "./pacotes";

/**
 * Teto de capacidades por agente. Não é burrice de produto: 60 tools num
 * prompt degradam a escolha do modelo (erra a tool, gasta contexto, alucina …
 */
export const TETO_TOOLS_POR_AGENTE = 27;

/** O mínimo que a regra precisa saber de uma capacidade. */
export interface CapacidadeSelecionavel {
  name: string;
  risco: ToolRisk;
  pacotes: ReadonlyArray<ToolBundle>;
  /**
   * `false` = o MOTOR descarta (capacidade do harness, ver
   * `lib/mcp/tools/ferramentas-do-harness.ts`).
   */
  marcavel?: boolean;
}

export type EstadoPacote = "ligado" | "parcial" | "desligado";

function doPacote(
  catalogo: ReadonlyArray<CapacidadeSelecionavel>,
  pacote: ToolBundle,
): CapacidadeSelecionavel[] {
  return catalogo.filter((c) => c.pacotes.includes(pacote) && c.marcavel !== false);
}

/** As que o toggle do pacote liga sozinho — tudo que não é `critico`. */
export function capacidadesAutomaticasDoPacote(
  catalogo: ReadonlyArray<CapacidadeSelecionavel>,
  pacote: ToolBundle,
): string[] {
  return doPacote(catalogo, pacote)
    .filter((c) => entraPorPacote(c.risco))
    .map((c) => c.name);
}

/** As que exigem marcação individual do humano — as `critico` do pacote. */
export function capacidadesCriticasDoPacote(
  catalogo: ReadonlyArray<CapacidadeSelecionavel>,
  pacote: ToolBundle,
): string[] {
  return doPacote(catalogo, pacote)
    .filter((c) => !entraPorPacote(c.risco))
    .map((c) => c.name);
}

/** "ligado" só quando TODAS as automáticas do pacote estão marcadas. */
export function estadoDoPacote(
  selecionadas: ReadonlyArray<string>,
  catalogo: ReadonlyArray<CapacidadeSelecionavel>,
  pacote: ToolBundle,
): EstadoPacote {
  const automaticas = capacidadesAutomaticasDoPacote(catalogo, pacote);
  if (automaticas.length === 0) return "desligado";

  const marcadas = automaticas.filter((n) => selecionadas.includes(n));
  if (marcadas.length === 0) return "desligado";
  return marcadas.length === automaticas.length ? "ligado" : "parcial";
}

/** Liga o pacote: acrescenta as automáticas que faltam, preserva o resto. */
export function ligarPacote(
  selecionadas: ReadonlyArray<string>,
  catalogo: ReadonlyArray<CapacidadeSelecionavel>,
  pacote: ToolBundle,
): string[] {
  const atual = new Set(selecionadas);
  for (const name of capacidadesAutomaticasDoPacote(catalogo, pacote)) {
    atual.add(name);
  }
  // Id que NÃO é do catálogo compilado sobrevive ao pacote. Hoje é a escolha de
  // ferramenta do servidor MCP externo (`mcp_externo:*`, #3586):
  const doCatalogo = new Set(catalogo.map((c) => c.name));
  const foraDoCatalogo = selecionadas.filter((n) => !doCatalogo.has(n));
  // Ordem do catálogo, não ordem de clique: a lista salva vira diff de versão
  // do agente, e diff que muda de ordem a cada clique é diff ilegível.
  return [...catalogo.map((c) => c.name).filter((n) => atual.has(n)), ...foraDoCatalogo];
}

/** Desliga o pacote — inclusive as `critico` dele. */
export function desligarPacote(
  selecionadas: ReadonlyArray<string>,
  catalogo: ReadonlyArray<CapacidadeSelecionavel>,
  pacote: ToolBundle,
  todosOsPacotes: ReadonlyArray<ToolBundle>,
): string[] {
  const sobrevivem = new Set<string>();
  for (const outro of todosOsPacotes) {
    if (outro === pacote) continue;
    if (estadoDoPacote(selecionadas, catalogo, outro) !== "ligado") continue;
    for (const capacidade of doPacote(catalogo, outro)) sobrevivem.add(capacidade.name);
  }

  const aRemover = new Set(doPacote(catalogo, pacote).map((c) => c.name));
  return selecionadas.filter((n) => !aRemover.has(n) || sobrevivem.has(n));
}

/** Quantas vagas ligar este pacote REALMENTE exige — contando as críticas dele. */
export function vagasExigidasPeloPacote(
  selecionadas: ReadonlyArray<string>,
  catalogo: ReadonlyArray<CapacidadeSelecionavel>,
  pacote: ToolBundle,
): number {
  const depois = new Set(ligarPacote(selecionadas, catalogo, pacote));
  for (const name of capacidadesCriticasDoPacote(catalogo, pacote)) depois.add(name);
  return depois.size;
}

export function vagasRestantes(selecionadas: ReadonlyArray<string>): number {
  return TETO_TOOLS_POR_AGENTE - selecionadas.length;
}

export function excedeuTeto(selecionadas: ReadonlyArray<string>): boolean {
  return selecionadas.length > TETO_TOOLS_POR_AGENTE;
}

/** O texto que o humano lê embaixo do nome da jornada. */
export function textoDaContagem(
  totalDoPacote: number,
  ligadas: number,
  t: (texto: string) => string = (texto) => texto,
): string {
  if (totalDoPacote === 0) return t("No capability available yet for this journey.");
  // O particípio concorda junto com o substantivo. Separá-los deixava
  // "1 de 1 capacidade ligadas" — latente hoje (o menor pacote tem 2), visível …
  const trecho = totalDoPacote === 1 ? t("capability enabled") : t("capabilities enabled");
  return `${ligadas} ${t("of")} ${totalDoPacote} ${trecho}`;
}
