import { moldeDeProvisionadora } from "./molde-de-provisionadora";

moldeDeProvisionadora({
  modulo: "honorarios",
  tabelas: ["honorarios_contratos", "honorarios_parcelas"],
  protecaoPropria: ["honorarios_contratos", "honorarios_parcelas"],
});
