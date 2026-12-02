
export function recarregarAba(): void {
  if (typeof window === "undefined") return;
  window.location.reload();
}
