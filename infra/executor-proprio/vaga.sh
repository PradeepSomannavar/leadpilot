#!/usr/bin/env bash
# A VACANCY of the executor itself: asks GitHub for a single-use credential
# (JIT runner, which runs at most one job and disappears), uploads a clean
# container with it, waits for the job to finish and repeats. Runs as
# systemd service `deskcomm-vaga@N` (N = vacancy number), installed by instalar.sh.
#
# One vacancy = one job at a time. Vacancies do not collide with each other
# even with fixed ports (e2e raises the Supabase in 54321/54322, the image
# test uses :3000) because each container has its own Docker and its own network.
set -uo pipefail

VAGA="${1:?uso: vaga.sh <número da vaga>}"
CONF=/etc/deskcomm-executor
REPO="$(cat "$CONF/repo" 2>/dev/null || echo melgarafael/DeskcommCRM)"
CPUS="$(cat "$CONF/cpus-por-vaga" 2>/dev/null || echo 4)"
MEMORIA="$(cat "$CONF/memoria-por-vaga" 2>/dev/null || echo 14g)"
IMAGEM=deskcomm-executor:atual
ROTULO=deskcomm-proprio

while true; do
  token="$(cat "$CONF/token" 2>/dev/null)" || token=""
  if [ -z "$token" ]; then
    echo "vaga ${VAGA}: sem token em ${CONF}/token — esperando" >&2
    sleep 60
    continue
  fi

  nome="deskcomm-vaga-${VAGA}-$(date +%s)"
  resposta=$(curl -fsS -X POST \
      -H "Authorization: Bearer ${token}" \
      -H "Accept: application/vnd.github+json" \
      -H "X-GitHub-Api-Version: 2022-11-28" \
      "https://api.github.com/repos/${REPO}/actions/runners/generate-jitconfig" \
      -d "{\"name\":\"${nome}\",\"runner_group_id\":1,\"labels\":[\"${ROTULO}\"],\"work_folder\":\"_work\"}") \
    || { echo "vaga ${VAGA}: o GitHub recusou a credencial (token vencido ou sem permissão Administration?) — nova tentativa em 60s" >&2; sleep 60; continue; }
  cfg=$(printf '%s' "$resposta" | jq -r '.encoded_jit_config // empty')
  [ -n "$cfg" ] || { echo "vaga ${VAGA}: resposta sem encoded_jit_config — nova tentativa em 60s" >&2; sleep 60; continue; }

  # Containers left over from the previous round (power outage, kill) would cause the
  # fixed `--name` to fail immediately — and each round would burn a new credential.
  docker rm -f "deskcomm-vaga-${VAGA}" >/dev/null 2>&1 || true

  echo "vaga ${VAGA}: ${nome} pronto, esperando job"
  docker run --rm --runtime=sysbox-runc \
    --name "deskcomm-vaga-${VAGA}" \
    --cpus "$CPUS" --memory "$MEMORIA" \
    -e JIT_CONFIG="$cfg" \
    "$IMAGEM"
  echo "vaga ${VAGA}: ${nome} terminou (código $?)"
  sleep 2
done
