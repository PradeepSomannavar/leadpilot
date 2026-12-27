
export function goToMfaChallenge(): void {
  window.location.assign(`/login/mfa?next=${encodeURIComponent(window.location.pathname)}`);
}
