/**
 * Leva o navegador ao desafio do código, de volta para a tela atual. É a saída
 * de uma ação recusada com `mfa_required`:
 */
export function irAoDesafioDeMfa(): void {
  window.location.assign(`/login/mfa?next=${encodeURIComponent(window.location.pathname)}`);
}
