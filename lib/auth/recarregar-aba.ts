/**
 * Recarregar a aba — O ÚNICO caminho é o pedido de quem está na tela (o botão
 * do aviso da #2335). Separado num módulo próprio de propósito:
 */
export function recarregarAba(): void {
  if (typeof window === "undefined") return;
  window.location.reload();
}
