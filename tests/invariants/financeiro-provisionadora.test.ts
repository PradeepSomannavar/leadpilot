import { moldeDeProvisionadora } from "./molde-de-provisionadora";

moldeDeProvisionadora({
  modulo: "financeiro",
  tabelas: ["sales", "sale_items", "commission_rules", "commissions", "loyalty_ledger"],
  protecaoPropria: ["sales", "sale_items", "commission_rules", "commissions", "loyalty_ledger"],
});
