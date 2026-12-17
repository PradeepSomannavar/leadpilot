#!/usr/bin/env bash
# Stores the Asaas SANDBOX API key outside the repository, without it
# passing through chat, the command line or the shell history. The OWNER is
# the one who runs it, after COPYING the key in the sandbox panel. Never
# print the key. When entering a terminal (the owner), it reads from the
# clipboard, speaks and clears it; with the input in a pipe (the test), it
# reads from the pipe, silently. Template: scripts/guardar-chave-stripe-teste.sh.
set -eu
umask 077
DIR="${HOME}/.config/deskcomm"
ARQ="${DIR}/asaas-sandbox.key"
if [ -t 0 ]; then INTERATIVO=1; CHAVE="$(pbpaste | tr -d '[:space:]')"; else INTERATIVO=0; CHAVE="$(tr -d '[:space:]')"; fi
falar() { if [ "${INTERATIVO}" = 1 ]; then say -v Luciana "$1" || true; fi; }
limpar() { if [ "${INTERATIVO}" = 1 ]; then pbcopy </dev/null; fi; }
case "${CHAVE}" in
  '$aact_hmlg_'*) ;;
  '$aact_prod_'*)
    limpar
    falar "Essa chave é de produção. Não guardei. Copie a chave do sandbox."
    echo "RECUSADO: chave de produção do Asaas. Nada foi guardado."
    exit 3 ;;
  *)
    # The old key, without an environment mark, MAY be production: it does not stay in the clipboard.
    case "${CHAVE}" in '$aact_'*) limpar ;; esac
    falar "Não achei uma chave do sandbox do Asaas copiada."
    echo 'RECUSADO: não recebi uma chave do sandbox ($aact_hmlg_). Chave antiga, sem a marca do ambiente, também é recusada: gere uma nova no sandbox.'
    exit 2 ;;
esac
mkdir -p "${DIR}"
chmod 700 "${DIR}"
printf '%s' "${CHAVE}" > "${ARQ}"
chmod 600 "${ARQ}"
limpar
falar "Chave guardada"
echo "Chave do sandbox guardada."
