/**
 * Os códigos que as funções `fn_extensions_*` levantam (`raise … message='extension_…'`), com a
 * frase e o status HTTP de cada um.
 *
 * Um código que falte aqui não vira erro conhecido: o serviço responde 503 "não foi possível
 * confirmar o resultado", e a tela guarda o pedido como incerto até alguém reconciliar. Por isso
 * `lib/extensions/erros-do-banco.test.ts` lê o bloco da migration 0271 e exige cada código nesta
 * tabela. Módulo puro, sem cliente de banco.
 */
export const SQL_ERRORS: Readonly<Record<string, { message: string; status: number }>> = {
  extension_forbidden: {
    message: "Your access changed. Sign in again to continue.",
    status: 403,
  },
  extension_invalid_input: {
    message: "Check the request details and try again.",
    status: 422,
  },
  extension_idempotency_conflict: {
    message: "This request was already used with other data. Reload the page.",
    status: 409,
  },
  extension_catalog_not_found: {
    message: "Catalog not found. Reload the extension list.",
    status: 404,
  },
  extension_catalog_revision_conflict: {
    message:
      "The catalog has an earlier or different revision than the one already admitted. Ask the maintainer for the current file.",
    status: 409,
  },
  extension_catalog_stale: {
    message: "The catalog changed during preparation. Reload the list before installing.",
    status: 409,
  },
  extension_entry_not_found: {
    message: "This version isn't in the admitted catalog. Reload the list.",
    status: 404,
  },
  extension_operation_not_found: {
    message: "Request not found. Check the installation history.",
    status: 404,
  },
  extension_operation_conflict: {
    message: "This request changed state. Check the history before continuing.",
    status: 409,
  },
  extension_installation_not_found: { message: "Extension not found.", status: 404 },
  extension_version_conflict: {
    message: "Different content already exists for this version. Ask the maintainer for a new version.",
    status: 409,
  },
  extension_permissions_changed: {
    message:
      "This version asks for different ports than the ones the organization accepted. Install it as a new extension.",
    status: 409,
  },
  extension_version_changed: {
    message: "The extension changed in another session. Reload before continuing.",
    status: 409,
  },
  extension_no_previous_version: {
    message: "There's no switch to undo on this extension.",
    status: 409,
  },
  // 410 e não 404: a extensão existiu e foi tirada de propósito, e a tela diz isso em vez de
  // sugerir que ela foi desativada nesta organização.
  extension_removed: {
    message: "The installation owner removed this extension from all organizations.",
    status: 410,
  },
  extension_artifact_mismatch: {
    message:
      "The received file doesn't match the admitted version. Ask the maintainer to check the release.",
    status: 422,
  },
  extension_revision_conflict: {
    message: "The configuration changed in another session. Reload before saving.",
    status: 409,
  },
  extension_active_limit: {
    message: "The active extension limit has been reached. Deactivate one before activating another.",
    status: 409,
  },
  extension_catalog_limit: {
    message: "This installation's catalog limit has been reached.",
    status: 409,
  },
  extension_installation_limit: {
    message: "This installation's package limit has been reached.",
    status: 409,
  },
  extension_module_unknown: {
    message: "This module doesn't exist in this version of the system. Update the installation and try again.",
    status: 404,
  },
  extension_core_update_in_progress: {
    message: "The system is being updated. Wait for it to finish before changing extensions.",
    status: 409,
  },
  extension_preparation_in_progress: {
    message:
      "A preparation is already in progress. In Recent activity, whoever requested it can resume it, and any installation owner can cancel it.",
    status: 409,
  },
};
