
export function reloadTab(): void {
  if (typeof window === "undefined") return;
  window.location.reload();
}
