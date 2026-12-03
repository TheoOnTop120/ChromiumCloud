#!/usr/bin/env bash
set -euo pipefail
umask 077
STAMP=$(date +%Y%m%d_%H%M%S)
DEST="${BACKUP_DIR:-/home/theo7/backups/chromium-cloud}"
mkdir -p "$DEST"
# DB + gateway data
docker run --rm -v chromiumcloud_chromium-gateway-data:/data -v "$DEST":/backup alpine \
  sh -c "tar czf /backup/gateway-data-$STAMP.tar.gz -C /data ." 
# profiles
for v in $(docker volume ls --format '{{.Name}}' | grep '^chromiumcloud_profile_'); do
  uid=${v#chromiumcloud_profile_}
  docker run --rm -v "$v":/data -v "$DEST":/backup alpine \
    sh -c "tar czf /backup/profile-${uid}-$STAMP.tar.gz -C /data ."
done
# Ensure only the owner can read the backup tree (tar runs as root in container)
docker run --rm -v "$DEST":/backup alpine sh -c 'chmod -R go-rwx /backup'
# prune old backups keeping last 7 of each prefix? simple: keep all
echo "Backup completed: $DEST (*$STAMP*)"
