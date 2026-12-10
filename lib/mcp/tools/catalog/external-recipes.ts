
import { declareTools } from "./types";

export const TOOLS_EXTERNAL_REVENUE = declareTools([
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
