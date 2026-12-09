# CI's own executor

A machine of ours that runs the heavy jobs of **our** work — push at `main` and PR of
branch of this repository — so that the GitHub queue remains for outside contributors.

Nothing changes until the repository variable `EXECUTOR_PROPRIO` is worth `ligado`
(Settings → Secrets and variables → Actions → Variables). Delete the variable is the
emergency: new jobs return immediately to the GitHub machines.

## Parts

| file | what is |
|---|---|
| `instalar.sh` | install Docker + Sysbox on a dedicated Ubuntu 24.04 amd64, request the token, connect vacancies and weekly update |
| `vaga.sh` | a vacancy: ask GitHub for a JIT runner (one job, single use), run a clean container with it, repeat |
| `Dockerfile` | the image of the vacancy — what the jobs presuppose from `ubuntu-latest` |
| `entrypoint.sh` | climb the Docker from inside the space and hand it to the runner |
| `so-o-que-e-nosso.sh` | the entry guard: refuses every job that is not ours, before the first step |
| `limpa-depois.sh` | the VPS persistent runners exit hook (below): cleans up what the job left on the host's Docker |

## Why does the guard live here

The repository is public, and in a fork `pull_request` GitHub runs the **fork** workflow — which
you can rewrite `runs-on:` to target this machine. The `runs-on` expression of our workflows
it only decides for those who don't edit it. The guard is written to the image and recorded as
`ACTIONS_RUNNER_HOOK_JOB_STARTED`; input script that fails causes the job not to run.

Aceita: `push`, `workflow_dispatch`, `schedule`, `merge_group`, e `pull_request` cuja branch mora
in this repository. Rejects the rest, including `pull_request_target` and unreadable payload.

It also refuses actors whose login ends in `[bot]`: dependabot opens PR with branch **this**
repository, and without this rule it would run dependency update with the host's Docker.

## Runners persistentes da VPS (`deskcomm-vps`)

Since 11/12/2026 there is a second runner, simpler than the vacancies: two common runners
(`vps-devops-1` and `-2`, labels `self-hosted, Linux, X64, deskcomm-vps`) on a VPS AlmaLinux 9,
running as user `gh-runner` (group `docker`, without sudo). Only the matrix `invariants-majors` of
`ci.yml` goes there, and only with the repository variable `RUNNER_PROPRIO=ligado`.

**Disable routing without a PR:** `gh variable set RUNNER_PROPRIO --body desligado`. This applies to new
jobs; those already in the runner's queue must be cancelled and rerun.

The two hooks in this directory are installed by root, out of reach of `gh-runner`:

```bash
install -d -m 755 /opt/deskcomm
install -m 755 -o root -g root so-o-que-e-nosso.sh limpa-depois.sh /opt/deskcomm/
for r in 1 2; do
  cat >> /home/gh-runner/runner-$r/.env <<'ENV'
ACTIONS_RUNNER_HOOK_JOB_STARTED=/opt/deskcomm/so-o-que-e-nosso.sh
ACTIONS_RUNNER_HOOK_JOB_COMPLETED=/opt/deskcomm/limpa-depois.sh
ENV
  # O `.env` é o que liga os ganchos: o runner não pode reescrevê-lo.
  chown root:root /home/gh-runner/runner-$r/.env
  chmod 644 /home/gh-runner/runner-$r/.env
  systemctl restart actions.runner.melgarafael-DeskcommCRM.vps-devops-$r.service
done
```

The scripts (`root:root 755`) and `.env` (`root:root 644`) are outside the writing range of the
`gh-runner` **through the file system**. This does not resist anyone who has the Docker of the host (see the
risks below): it is protection against deception and against outside code, not against our hostile job.

| hook | when | what do you do |
|---|---|---|
| `so-o-que-e-nosso.sh` | before the first step | refuses fork, bot, other repository and event outside the list; rejected, the job does not run |
| `limpa-depois.sh` | after the job, even when canceled | removes containers with `deskcomm.worktree=$GITHUB_WORKSPACE` (the label that `scripts/test-db.sh` and `scripts/test-update-com-dados.sh` write to), containers that have been stopped for more than 6 hours, unowned volumes, and empties `RUNNER_TEMP` |

Cleaning is by checkout, and not by run/job, because both legs of the matrix have the same
`GITHUB_RUN_ID` and the same `GITHUB_JOB` and run together, one on each runner: one label per run/job
would make the first one to finish erase the Postgres of the other. Checkout is a single runner, and each
runner runs one job at a time.

Packages that jobs presuppose: Docker, `git`, `jq` (guard), `curl`, `tar`. `psql` no: o
`test:db` uses the `psql` from inside the container.

**Riscos conhecidos**

- **The hook prevents code from OUTSIDE (fork, bot) from running on the host. Does not protect the host of a job
OURS.** `gh-runner` is in the `docker` group, which in practice is equivalent to root on the host: a job
ours — or a committed dependency on our PR — can mount `/` in a container, rewrite
the hooks and `.env` and leave persistence for the following jobs, including `main`. Accepted
because only the team opens PR with a branch from this repository. The `HOME` in `RUNNER_TEMP` only takes away the
accidental path (cache and pnpm written to HOME and read by the next job); is not a barrier.
Next steps, **not done**: ephemeral runner (JIT, one per job, like `vaga.sh` here), Docker
rootless to `gh-runner`, or take these jobs to the container job design
disposable that this directory already describes.
- Without `gh` on the VPS, `scripts/conferir-isolamento-do-kit.sh` asks the API for the latest release
anonymous, with a ceiling of 60 queries/hour per IP, and both runners leave via the same IP. Install the
binary `gh` does not put a secret on the host: it would use the `GH_TOKEN` that the job itself passes.
- If both runners fall, the legs routed to them wait in line (up to ~24h) instead of
fails, and check `invariants` waits along. The button is the variable above.

## Why one space per container (Sysbox)

`e2e` goes up Supabase on fixed ports (54321/54322) and the image test uses `:3000` and fixed names
container: two jobs in the same Docker collide. Each vacancy has its own Docker and its own network,
without `--privileged`, and the container is discarded at the end of the job.

## Tamanho

One slot = 4 cores and 14 GB, like `ubuntu-latest`. Measured on 15–18/09/2026: our work
held ~5 jobs on average and more than 10 17% of the time (under the cap of 20 at the time, so demand
real is bigger). 8 spaces cover the peaks.

## Operation

```bash
journalctl -u deskcomm-vaga@1 -f                          # log de uma vaga
sudo bash /opt/deskcomm-executor/instalar.sh atualizar    # reconstrói a imagem agora
systemctl list-timers deskcomm-executor-atualizar.timer   # próxima atualização automática
```

Watched by `tests/unit/executor-proprio-so-roda-o-que-e-nosso.test.ts`.
