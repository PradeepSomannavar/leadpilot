/**
 * Capacidade do BANCO DE DADOS EXTERNO: consultar receitas prontas (Spec 25 R1).
 *
 * `modulo: "banco_externo"`: com o módulo desligado em `/admin/sistema`, esta
 * entrada some da tela de capacidades, do agente publicado e do cliente MCP
 * externo. Ver `deModuloDesligado` em `./index.ts`.
 */
import { declararTools } from "./tipos";

export const TOOLS_RECEITAS_EXTERNAS = declararTools([
  {
    name: "crm_consultar_receita",
    category: "read",
    rotulo: "Look up ready-made recipes from the connected database",
    explicacao:
      "Lists the connection's ready-made recipes (e.g.: WooCommerce products, or the content of any post type on a WordPress site) and runs one of them with filters, so the assistant answers the customer with the real data from the source database — read only.",
    oQueToca: "Connected database",
    risco: "seguro",
    pacotes: ["organizar"],
    modulo: "banco_externo",
  },
]);
