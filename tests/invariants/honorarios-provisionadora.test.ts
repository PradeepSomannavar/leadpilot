import { provisionerTemplate } from "./provisionadora-template";

provisionerTemplate({
  modulo: "honorarios",
  tabelas: ["honorarios_contratos", "honorarios_parcelas"],
  protecaoPropria: ["honorarios_contratos", "honorarios_parcelas"],
});
