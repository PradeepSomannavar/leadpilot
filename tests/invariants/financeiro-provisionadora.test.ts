import { provisionerTemplate } from "./molde-de-provisionadora";

provisionerTemplate({
  modulo: "financeiro",
  tabelas: ["sales", "sale_items", "commission_rules", "commissions", "loyalty_ledger"],
  protecaoPropria: ["sales", "sale_items", "commission_rules", "commissions", "loyalty_ledger"],
});
