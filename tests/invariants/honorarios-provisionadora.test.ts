import { provisionerTemplate } from "./molde-de-provisionadora";

provisionerTemplate({
  modulo: "honorarios",
  tabelas: ["honorarios_contratos", "honorarios_parcelas"],
  protecaoPropria: ["honorarios_contratos", "honorarios_parcelas"],
});
