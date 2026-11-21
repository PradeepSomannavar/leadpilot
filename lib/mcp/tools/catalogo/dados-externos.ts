/** Capacidades do BANCO DE DADOS EXTERNO (Fase 5). */
import { declararTools } from "./tipos";

export const TOOLS_DADOS_EXTERNOS = declararTools([
  {
    name: "crm_describe_external_data",
    category: "read",
    rotulo: "View the connected database's tables",
    explicacao:
      "Shows which tables and fields exist in the database you connected, so the assistant knows where to look for the data before replying.",
    oQueToca: "Connected database",
    risco: "seguro",
    // Em "Organizar a operação", e não em "Atender"/"Vender": estas são
    // capacidades de FONTE DE DADOS, configuradas junto das demais integrações …
    pacotes: ["organizar"],
    modulo: "banco_externo",
  },
  {
    name: "crm_query_external_data",
    category: "read",
    rotulo: "Look up data in the connected database",
    explicacao:
      "Reads the contents of a table in the database you connected, with filters, so the assistant can answer the client with the real data instead of guessing.",
    oQueToca: "Connected database",
    risco: "seguro",
    pacotes: ["organizar"],
    modulo: "banco_externo",
  },
]);
