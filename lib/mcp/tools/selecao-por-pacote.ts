/** A regra de quais capacidades um pacote liga e desliga. */
import { isIncludedByPackage, type ToolBundle, type ToolRisk } from "./pacotes";

/**
 * Teto de capacidades por agente. Não é burrice de produto: 60 tools num
 * prompt degradam a escolha do modelo (erra a tool, gasta contexto, alucina …
 */
export const TOOLS_PER_AGENT_CAP = 27;

/** O mínimo que a regra precisa saber de uma capacidade. */
export interface SelectableCapability {
  name: string;
  risco: ToolRisk;
  pacotes: ReadonlyArray<ToolBundle>;
  /**
   * `false` = o MOTOR descarta (capacidade do harness, ver
   * `lib/mcp/tools/ferramentas-do-harness.ts`).
   */
  marcavel?: boolean;
}

export type PackageState = "ligado" | "parcial" | "desligado";

function ofPackage(
  catalog: ReadonlyArray<SelectableCapability>,
  packageValue: ToolBundle,
): SelectableCapability[] {
  return catalog.filter((c) => c.pacotes.includes(packageValue) && c.marcavel !== false);
}

/** As que o toggle do pacote liga sozinho — tudo que não é `critico`. */
export function automaticPackageCapabilities(
  catalog: ReadonlyArray<SelectableCapability>,
  packageValue: ToolBundle,
): string[] {
  return ofPackage(catalog, packageValue)
    .filter((c) => isIncludedByPackage(c.risco))
    .map((c) => c.name);
}

/** As que exigem marcação individual do humano — as `critico` do pacote. */
export function criticalPackageCapabilities(
  catalog: ReadonlyArray<SelectableCapability>,
  packageValue: ToolBundle,
): string[] {
  return ofPackage(catalog, packageValue)
    .filter((c) => !isIncludedByPackage(c.risco))
    .map((c) => c.name);
}

/** "ligado" só quando TODAS as automáticas do pacote estão marcadas. */
export function packageState(
  selected: ReadonlyArray<string>,
  catalog: ReadonlyArray<SelectableCapability>,
  packageValue: ToolBundle,
): PackageState {
  const automatic = automaticPackageCapabilities(catalog, packageValue);
  if (automatic.length === 0) return "desligado";

  const booked = automatic.filter((n) => selected.includes(n));
  if (booked.length === 0) return "desligado";
  return booked.length === automatic.length ? "ligado" : "parcial";
}

/** Liga o pacote: acrescenta as automáticas que faltam, preserva o resto. */
export function enablePackage(
  selected: ReadonlyArray<string>,
  catalog: ReadonlyArray<SelectableCapability>,
  packageValue: ToolBundle,
): string[] {
  const current = new Set(selected);
  for (const name of automaticPackageCapabilities(catalog, packageValue)) {
    current.add(name);
  }
  // Id que NÃO é do catálogo compilado sobrevive ao pacote. Hoje é a escolha de
  // ferramenta do servidor MCP externo (`mcp_externo:*`, #3586):
  const ofCatalog = new Set(catalog.map((c) => c.name));
  const outsideOfCatalog = selected.filter((n) => !ofCatalog.has(n));
  // Ordem do catálogo, não ordem de clique: a lista salva vira diff de versão
  // do agente, e diff que muda de ordem a cada clique é diff ilegível.
  return [...catalog.map((c) => c.name).filter((n) => current.has(n)), ...outsideOfCatalog];
}

/** Desliga o pacote — inclusive as `critico` dele. */
export function disablePackage(
  selected: ReadonlyArray<string>,
  catalog: ReadonlyArray<SelectableCapability>,
  packageValue: ToolBundle,
  allThePackages: ReadonlyArray<ToolBundle>,
): string[] {
  const survive = new Set<string>();
  for (const other of allThePackages) {
    if (other === packageValue) continue;
    if (packageState(selected, catalog, other) !== "ligado") continue;
    for (const capacity of ofPackage(catalog, other)) survive.add(capacity.name);
  }

  const aRemove = new Set(ofPackage(catalog, packageValue).map((c) => c.name));
  return selected.filter((n) => !aRemove.has(n) || survive.has(n));
}

/** Quantas vagas ligar este pacote REALMENTE exige — contando as críticas dele. */
export function requiredPackageSlots(
  selected: ReadonlyArray<string>,
  catalog: ReadonlyArray<SelectableCapability>,
  packageValue: ToolBundle,
): number {
  const after = new Set(enablePackage(selected, catalog, packageValue));
  for (const name of criticalPackageCapabilities(catalog, packageValue)) after.add(name);
  return after.size;
}

export function remainingSlots(selected: ReadonlyArray<string>): number {
  return TOOLS_PER_AGENT_CAP - selected.length;
}

export function exceedsCap(selected: ReadonlyArray<string>): boolean {
  return selected.length > TOOLS_PER_AGENT_CAP;
}

/** O texto que o humano lê embaixo do nome da jornada. */
export function countText(
  totalOfPackage: number,
  enabled: number,
  t: (text: string) => string = (text) => text,
): string {
  if (totalOfPackage === 0) return t("No capability available yet for this journey.");
  // O particípio concorda junto com o substantivo. Separá-los deixava
  // "1 de 1 capacidade ligadas" — latente hoje (o menor pacote tem 2), visível …
  const segment = totalOfPackage === 1 ? t("capability enabled") : t("capabilities enabled");
  return `${enabled} ${t("of")} ${totalOfPackage} ${segment}`;
}
