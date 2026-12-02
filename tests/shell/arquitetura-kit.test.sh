#!/usr/bin/env bash
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
COMMON="$ROOT/hostgator-setup-kit/_common.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"

# `uname` is the only signal the guard reads. The other three are
# sentinels: if `_common.sh` calls docker, curl or git before the guard refuses,
# there is a trace and the test fails even if the final message appears correct.
#
# The range is the `_common.sh`, not the actual install.sh/update.sh. The
# callers below are minimal wrappers that just load `_common.sh` with the
# script NAME, which is what the guard checks. The real install.sh already
# calls docker and git (dependency check and, if necessary, the clone)
# before loading `_common.sh`, and this is left out of this test; what it
# measures is that the refusal comes before any work done by `_common.sh` himself.
#
# ⚠️ THIS FILE MEASURES THE **NEW** INSTALLATION (#1042) — and new is the
# test working directory: run from `$TMP`, which has neither compose nor
# `.env`, it is exactly the state in which install.sh arrives at `source
# _common.sh` right after cloning (it writes `.env` only later). The
# installation that ALREADY EXISTS, in which refusal becomes a warning for the
# script to achieve recovery by local build (#1060/#1143), has its own
# end-to-end proof in `tests/shell/guarda-arm-nao-mata-a-recuperacao.test.sh` (#1266).
cat > "$TMP/bin/uname" <<'SH'
#!/usr/bin/env bash
if [ "${1:-}" = "-m" ]; then
  printf '%s\n' "${FAKE_ARCH:-x86_64}"
  exit 0
fi
printf '%s\n' "${FAKE_ARCH:-x86_64}"
SH

for cmd in docker curl git; do
  cat > "$TMP/bin/$cmd" <<SH
#!/usr/bin/env bash
touch "$TMP/tocou-$cmd"
printf 'sentinela $cmd não deveria ter sido chamado\n' >&2
exit 99
SH
  chmod +x "$TMP/bin/$cmd"
done
chmod +x "$TMP/bin/uname"

fail=0

rodar_como() {
  local nome="$1" arch="$2" wrapper="$TMP/$nome" out rc
  cat > "$wrapper" <<SH
#!/usr/bin/env bash
. "$COMMON"
printf 'DEPOIS_DA_GUARDA\n'
SH
  chmod +x "$wrapper"

  # The `cd "$TMP"` is what maintains this test by measuring the NEW INSTALLATION. The guard
  # of #1266 decides what exists on the disk (compose + `.env`), and
  # the directory where `pnpm test:shell` runs is the clone — which has
  # `docker-compose.prod.yml`. Without this `cd`, the test would measure
  # the existing installation of whoever has the clone in hand, it would
  # turn red with the change of #1266 and, worse, the fix could return
  # to "verde" due to running in the wrong directory. `$TMP` has neither.
  if out="$(cd "$TMP" && env FAKE_ARCH="$arch" PATH="$TMP/bin:$PATH" bash "$wrapper" 2>&1)"; then rc=0; else rc=$?; fi
  printf '%s\n' "$rc" > "$TMP/rc-$nome-$arch"
  printf '%s' "$out" > "$TMP/out-$nome-$arch"
}

for nome in install.sh update.sh; do
  rodar_como "$nome" riscv64
  rc="$(cat "$TMP/rc-$nome-riscv64")"
  out="$(cat "$TMP/out-$nome-riscv64")"

  if [ "$rc" -eq 0 ]; then
    printf '✗ %s aceitou riscv64\n' "$nome"; fail=1
  elif ! printf '%s' "$out" | grep -q 'riscv64'; then
    printf '✗ %s recusou sem dizer a arquitetura encontrada\n' "$nome"; fail=1
  elif ! grep -qF 'linux/amd64 and linux/arm64' <<<"$out"; then
    printf '✗ %s recusou sem dizer quais imagens estão disponíveis\n' "$nome"; fail=1
  elif ! grep -qF 'x86_64/amd64 or ARM64/aarch64' <<<"$out"; then
    printf '✗ %s recusou sem orientar as arquiteturas de VPS suportadas\n' "$nome"; fail=1
  elif printf '%s' "$out" | grep -q 'DEPOIS_DA_GUARDA'; then
    printf '✗ %s continuou depois da recusa\n' "$nome"; fail=1
  else
    printf '✓ %s recusa riscv64 com a causa correta\n' "$nome"
  fi
done

for cmd in docker curl git; do
  if [ -e "$TMP/tocou-$cmd" ]; then
    printf '✗ a guarda tocou em %s antes de recusar riscv64\n' "$cmd"; fail=1
  else
    printf '✓ _common.sh recusa riscv64 antes de tocar em %s\n' "$cmd"
  fi
done

# Counterweight: ARM64 now crosses the guard without consulting Docker or trying to
# build an image on the VPS; the selection of WAHA is the responsibility of the installer.
for arch in aarch64 arm64; do
  rodar_como install.sh "$arch"
  rc="$(cat "$TMP/rc-install.sh-$arch")"
  out="$(cat "$TMP/out-install.sh-$arch")"
  if [ "$rc" -ne 0 ] || ! printf '%s' "$out" | grep -q 'DEPOIS_DA_GUARDA'; then
    printf '✗ ARM64 (%s) deveria atravessar a guarda\n' "$arch"; fail=1
  else
    printf '✓ ARM64 (%s) atravessa a guarda\n' "$arch"
  fi

  imagem_waha="$(cd "$TMP" && env FAKE_ARCH="$arch" PATH="$TMP/bin:$PATH" \
    bash -c '. "$1"; imagem_waha_padrao_para_host' _ "$COMMON")"
  if [ "$imagem_waha" != 'devlikeapro/waha:noweb-arm-2026.7.2' ]; then
    printf '✗ ARM64 (%s) escolheu WAHA inesperado: %s\n' "$arch" "$imagem_waha"; fail=1
  else
    printf '✓ ARM64 (%s) escolhe WAHA NOWEB ARM64 pinado\n' "$arch"
  fi
done

imagem_waha="$(cd "$TMP" && env FAKE_ARCH=x86_64 PATH="$TMP/bin:$PATH" \
  bash -c '. "$1"; imagem_waha_padrao_para_host' _ "$COMMON")"
if [ "$imagem_waha" != 'devlikeapro/waha:latest-2026.7.2' ]; then
  printf '✗ x86_64 escolheu WAHA inesperado: %s\n' "$imagem_waha"; fail=1
else
  printf '✓ x86_64 mantém o WAHA NOWEB pinado atual\n'
fi

# Counterbalance: the guard cannot turn the amd64 requirement into a blanket refusal.
rodar_como update.sh x86_64
rc="$(cat "$TMP/rc-update.sh-x86_64")"
out="$(cat "$TMP/out-update.sh-x86_64")"
if [ "$rc" -ne 0 ] || ! printf '%s' "$out" | grep -q 'DEPOIS_DA_GUARDA'; then
  printf '✗ x86_64 deveria atravessar a guarda\n'; fail=1
else
  printf '✓ x86_64 atravessa a guarda\n'
fi

exit "$fail"
