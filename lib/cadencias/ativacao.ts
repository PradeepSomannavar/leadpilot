import { todosOsPassos } from "./arvore";
import { configuracaoDaCadenciaSchema } from "./schemas";
import type { Cadencia } from "./tipos";
/** Só libera o que tem consumidor real. Dados antigos continuam legíveis. */
export function problemasParaAtivar(c: Pick<Cadencia, "configuracao" | "passos">, t: (texto: string) => string = (texto) => texto): string[] {
  const out: string[] = [];
  const passos = todosOsPassos(c.passos);
  if (!passos.some((p) => p.tipo === "email")) out.push(t("The sequence needs at least one email."));
  if (!configuracaoDaCadenciaSchema.safeParse(c.configuracao).success || c.configuracao.janela.inicio >= c.configuracao.janela.fim || c.configuracao.janela.dias.length === 0) out.push(t("Review the days, hours and time zone of the sending window."));
  if (passos.some((p) => p.tipo === "whatsapp" || (p.tipo === "ramo" && p.condicao.tipo !== "abriu"))) out.push(t("WhatsApp, clicks and replies can't run in this module yet. Remove those steps before activating."));
  if (c.configuracao.somenteEmailValidado || c.configuracao.caixaPadraoId !== null || c.configuracao.paradas.respondeu || c.configuracao.paradas.bounce || !c.configuracao.paradas.descadastro) out.push(t("Use the installation's mail transport and mandatory unsubscribe. Custom mailboxes, external validation and stopping on reply or bounce are not available yet."));
  return out;
}
