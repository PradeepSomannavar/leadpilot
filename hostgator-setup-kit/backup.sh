#!/usr/bin/env bash
# Backup: database dump (Supabase) + snapshot of WhatsApp sessions.
# Supabase free does NOT have automatic backup — run this on a daily cron.
#
#   crontab -e →  0 3 * * *  cd /caminho/deskcommcrm && bash hostgator-setup-kit/backup.sh
source "$(dirname "$0")/_common.sh"
enter_project

BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
# Backup is the entire database, the WhatsApp session (whoever reads it speaks using the
# company number) and the client attachments: only the owner reads it. Every backup file
# is born on the HOST, from this umask and with owner = whoever called it: the `tar` of
# the containers send the snapshot via standard output instead of writing to a mount —
# written inside, it would be born from the umask of the image (022) and from the root of
# the container, unreadable for anyone who runs the backup through the docker group.
# `chmod` closes the folder that an old backup left 755; where the file system refuses it
# (CIFS/NFS), the backup follows — the files are already born 600 — instead of dropping update.sh.
umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR" 2>/dev/null \
  || c_ylw "⚠ I couldn't lock down the folder $BACKUP_DIR (chmod 700): this backup's files are readable only by the owner, but the folder stayed as it was."
# ── One backup per destination folder (#4222) ───────────────────────────────────
# The daily cron and the update.sh security backup are TWO paths for this
# script, and the host timestamp is accurate to the second: two processes in
# the same second open the SAME `.db-<ts>.sql.gz.parcial`, one validates and
# publishes, and the other — which still has the inode open for writing — writes
# over the already published dump. Measured in the test: the file goes on to fail
# `gzip -t` with "trailing garbage ignored", and the second process dies on `mv`.
#
# The lock lives in the DESTINATION DIRECTORY, and not in /tmp: the
# disputed resource is the backups folder, and two different folders
# (production and a test clone next to it) have no reason to wait. `flock` on
# the file descriptor, not `mkdir` as the lock: the kernel releases the lock
# when the process dies, by ANY path — `die`, disk full, `kill -9`. Lock
# trapped by a backup that died would stop cron silently, which is worse than running.
#
# The lock covers the entire script: the `mv` that publishes the dump is the
# last validation step, and is precisely the window that the issue measured.
lock="$BACKUP_DIR/.backup.lock"
# Those who WAIT are only those who cannot accept "já tem outro
# rodando": update.sh demands a backup of this moment as a network before
# touching the database. Cron doesn't wait — for him, two backups at the
# same time is a waste, and failing so would fill the email box without any
# backup having ceased to exist; 0 exits EXPLICITLY STATING what happened.
espera="${BACKUP_ESPERA_LOCK:-0}"
case "$espera" in ''|*[!0-9]*) espera=0 ;; esac
if command -v flock >/dev/null 2>&1; then
  if exec 9>"$lock"; then
    if ! flock -w "$espera" 9; then
      if [ "$espera" -gt 0 ]; then
        die "another backup has been running in this folder ($BACKUP_DIR) for more than ${espera}s — I won't continue without a backup of this moment."
      fi
      c_ylw "⚠ another backup is running in this folder ($BACKUP_DIR) — exiting without touching any file. The running backup publishes its own dump; two at the same time would corrupt the file (#4222)."
      exit 0
    fi
  else
    c_ylw "⚠ I couldn't create the lock $lock: continuing without mutual exclusion — don't run two backups at the same time in this folder."
  fi
else
  c_ylw "⚠ flock doesn't exist on this system: continuing without mutual exclusion — don't run two backups at the same time in this folder."
fi

# Timestamp comes from the host (not from the script) to maintain kit
# determinism. After the purpose lock: two processes cannot be born with the same name.
ts="$(date +%Y%m%d-%H%M%S)"

step "Database dump → $BACKUP_DIR/db-$ts.sql.gz"
# Through the SCHEMA (url_do_schema) connection, not through the app: `pg_dump`
# only dumps what the role sees, and with a smaller role — the one we recommend in
# `.env` for those who use Supabase itself — the backup comes out PARTIAL and
# comes out green. Silent backup failure is the worst failure: it only appears when
# restoring. The dump only receives its definitive name after checking it — the
# same pattern `.parcial` + `mv` as the WhatsApp snapshot below. Two guards, two cases:
#   1. a pipe step fails (`gzip` dies with disk full, `pg_dump` exits ≠0):
#      `if !` takes the exit and deletes the cut file — without it,
#      `set -e` would abort right there and the cut `db-*.sql.gz` would
#      remain in the folder, within retention and within reach of restore;
#   2. the pipe exits with zero but the file is not read: `gzip -t` cycles through the file
#      integer and checks the CRC. BACKUP THAT NOBODY CAN READ IS NOT BACKUP.
parcial_db="$BACKUP_DIR/.db-$ts.sql.gz.parcial"
if ! pg_container postgres:17-alpine pg_dump "$(url_do_schema)" --no-owner --no-privileges \
     | gzip > "$parcial_db"; then
  rm -f "$parcial_db"
  die "the database dump failed halfway (disk full? pg_dump interrupted?) — I removed the incomplete file. Without a valid backup, don't go ahead with an update."
fi
if ! gzip -t "$parcial_db" 2>/dev/null; then
  rm -f "$parcial_db"
  die "the database dump came out corrupted (gzip -t failed) — I removed the file so nobody relies on it. Without a valid backup, don't go ahead with an update."
fi
mv "$parcial_db" "$BACKUP_DIR/db-$ts.sql.gz"
c_grn "✓ banco: $(du -h "$BACKUP_DIR/db-$ts.sql.gz" | awk '{print $1}') (conferido)"

step "Snapshot of the WhatsApp sessions → $BACKUP_DIR/waha-$ts.tgz"
vol="$(volume_waha_data)"
# Give the archive its final name only after PROVING it contains a session. A
# wrong or empty volume would produce a ~87-byte .tgz whose `tar` exits zero:
# the step would report "✓ sessões WhatsApp salvas", the worthless archive
# would enter the 14-backup retention set, and the lost WhatsApp pairing — what
# this snapshot is meant to preserve — would only be discovered during restore.
parcial="$BACKUP_DIR/.waha-$ts.tgz.parcial"
if ! docker run --rm -v "${vol}:/data:ro" alpine:3.20 tar czf - -C /data . 2>/dev/null > "$parcial"; then
  rm -f "$parcial"
  c_ylw "⚠ I couldn't read the sessions volume ('$vol'): the database backup is done, but the WhatsApp pairing did NOT go into it."
elif ! tar_tem_sessao "$parcial"; then
  rm -f "$parcial"
  c_ylw "⚠ the sessions snapshot came out EMPTY — the waha container's /app/.sessions mount resolved to '$vol' and has no saved session. This backup does NOT save the WhatsApp pairing (the restore will ask for the QR code again). Check the mount before considering the backup complete."
else
  mv "$parcial" "$BACKUP_DIR/waha-$ts.tgz"
  c_grn "✓ WhatsApp sessions saved ($(du -h "$BACKUP_DIR/waha-$ts.tgz" | awk '{print $1}'))"
fi

# Single-server: the ATTACHMENTS (photos, documents) live on the disk of this
# VPS, in the Storage of Supabase (STORAGE_BACKEND=file) — the dump above only
# takes the lines that point to them. Without this step the backup said
# "concluído" and the restore returned broken attachments. So here failure is FAILURE.
if [ "${SINGLE_SERVER:-0}" = "1" ]; then
  step "Attachments (Storage) → $BACKUP_DIR/storage-$ts.tgz"
  parcial_st="$BACKUP_DIR/.storage-$ts.tgz.parcial"
  origem_storage="$(dir_do_supabase)/volumes/storage"
  # -v creates the missing source and tar archives an empty folder
  # successfully. --mount refuses the missing source. The source field in quotes is CSV.
  if ! docker run --rm \
       --mount "type=bind,\"source=${origem_storage//\"/\"\"}\",target=/data,readonly" alpine:3.20 \
       tar czf - -C /data . > "$parcial_st"; then
    rm -f "$parcial_st"
    die "I couldn't save the attached files: this backup is NOT complete."
  fi
  mv "$parcial_st" "$BACKUP_DIR/storage-$ts.tgz"
  c_grn "✓ anexos: $(du -h "$BACKUP_DIR/storage-$ts.tgz" | awk '{print $1}')"
fi

# Retention: Keeps the most recent 14 of each type.
step "Cleaning up old backups (keeps 14)"
(ls -1t "$BACKUP_DIR"/db-*.sql.gz 2>/dev/null || true) | tail -n +15 | xargs -r rm -f 2>/dev/null || true
(ls -1t "$BACKUP_DIR"/waha-*.tgz 2>/dev/null || true) | tail -n +15 | xargs -r rm -f 2>/dev/null || true
(ls -1t "$BACKUP_DIR"/storage-*.tgz 2>/dev/null || true) | tail -n +15 | xargs -r rm -f 2>/dev/null || true
c_grn "✓ backup completed in $BACKUP_DIR"
