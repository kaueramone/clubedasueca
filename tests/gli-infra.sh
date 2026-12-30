#!/usr/bin/env bash
# Cold copy of the two volumes of the disposable local CLI project.
# Invoke only via gli-infra.cjs. Archives never leave the scratch directory.
set -euo pipefail
trap 'echo "failed at line $LINENO" >&2' ERR
umask 077
export SUPABASE_TELEMETRY_DISABLED=true
export DOCKER_HOST=unix:///var/run/docker.sock
unset DOCKER_CONTEXT
action=$1
dir=$2
[[ "$dir" =~ ^/tmp/sueca-gli\.[A-Za-z0-9]{8}$ && $(realpath "$dir") == "$dir" && -O "$dir" ]]
cd "$dir"
source_project=sueca_gli_local29
target=sueca_gli_restore29
network=${target}_loop
label=com.supabase.cli.project
grep -qx 'project_id = "sueca_gli_local29"' caso/supabase/config.toml
[[ $(docker inspect --format '{{.Id}}' supabase_db_$source_project) == "$(cat container.id)" ]]
echo '0f857e1a48707428a981920d9763be206da03ada24fe40a0390bc37593a27df3  supabase' | sha256sum --check --status
volume_meta() {
  docker volume inspect --format '{{.Driver}} {{index .Labels "com.supabase.cli.project"}}' "$1"
}
assert_source() {
  for service in db storage auth kong rest realtime; do
    [[ $(docker inspect --format '{{index .Config.Labels "com.supabase.cli.project"}}' "supabase_${service}_$source_project") == "$source_project" ]]
  done
  for service in db storage; do
    volume="supabase_${service}_$source_project"
    [[ $(volume_meta "$volume") == "local $source_project" ]]
    [[ $(docker inspect --format '{{range .Mounts}}{{.Name}}{{end}}' "$volume") == "$volume" ]]
  done
}
offline() {
  [[ -z $(docker ps --filter "label=$label=$source_project" --quiet) ]]
  for type in db storage; do
    [[ -z $(docker ps --filter "volume=supabase_${type}_$source_project" --quiet) ]]
  done
}
target_owned() {
  [[ -d restored && ! -L restored && -O restored ]]
  grep -qx 'project_id = "sueca_gli_restore29"' restored/supabase/config.toml
  [[ $(docker network inspect --format '{{.Id}}' "$network") == "$(cat restored/network.id)" ]]
  for type in db storage; do
    [[ $(volume_meta "supabase_${type}_$target") == "local $target" ]]
  done
}
assert_source
case "$action" in
  copy)
    [[ ! -e restored && -z $(docker ps --all --filter "name=$target" --quiet) ]]
    [[ -z $(docker volume ls --filter "name=$target" --quiet) && -z $(docker network ls --filter "name=$target" --quiet) ]]
    [[ -z $(ss -ltnH 'sport = :56841 or sport = :56842') ]]
    # Only use GNU tar from the local helper image, never its database process.
    helper=$(docker image inspect postgres:16 --format '{{.Id}}')
    tar_image=(docker run --network=none --pull=never --rm --read-only --entrypoint tar)
    "${tar_image[@]}" "$helper" --version | grep -q 'GNU tar'
    mkdir -p restored/supabase
    sed -E 's/^project_id = "sueca_gli_local29"/project_id = "sueca_gli_restore29"/;s/5674([0-9])/5684\1/g' caso/supabase/config.toml >restored/supabase/config.toml
    docker network create --driver bridge --opt com.docker.network.bridge.host_binding_ipv4=127.0.0.1 "$network" >restored/network.id
    for type in db storage; do
      docker volume create --driver local --label "$label=$target" --label "com.docker.compose.project=$target" "supabase_${type}_$target" >/dev/null
    done
    target_owned
    docker stop --timeout 8 "supabase_kong_$source_project" >/dev/null
    docker stop --timeout 8 "supabase_rest_$source_project" "supabase_auth_$source_project" \
      "supabase_realtime_$source_project" "supabase_storage_$source_project" >/dev/null
    db="supabase_db_$source_project"
    postgres_image=$(docker inspect --format '{{.Image}}' "$db")
    docker update --restart=no "$db" >/dev/null
    # PID 1 is the CLI shell, not Postgres. Check the actual cluster, not the shell exit code.
    docker exec --user postgres "$db" pg_ctl stop -D /var/lib/postgresql/data -m fast -W >/dev/null
    for i in {1..60}; do
      [[ $(docker inspect --format '{{.State.Running}}' "$db") == false ]] && break
      sleep 0.5
    done
    offline
    docker run --rm --pull=never --network=none --read-only --entrypoint pg_controldata \
      -v "$db:/snapshot:ro" "$postgres_image" /snapshot | grep -E '^Database cluster state: +shut down$' >/dev/null
    for type in db storage; do
      "${tar_image[@]}" -v "supabase_${type}_$source_project:/snapshot:ro" "$helper" \
        --xattrs --numeric-owner -C /snapshot -cf - . >"restored/$type.tar"
    done
    sha256sum restored/db.tar restored/storage.tar >restored/manifest
    sha256sum --check --status restored/manifest
    # Negative control on a deliberately truncated stream. Keep both archives untouched.
    [[ $(head -c 100 restored/storage.tar | sha256sum | cut -d' ' -f1) != "$(sha256sum restored/storage.tar | cut -d' ' -f1)" ]]
    stat -c '%s' restored/db.tar restored/storage.tar
    sha256sum restored/manifest | cut -d' ' -f1
    for type in db storage; do
      volume="supabase_${type}_$target"
      [[ -z $(docker ps --filter "volume=$volume" --quiet) ]]
      [[ -z $("${tar_image[@]}" -v "$volume:/snapshot:ro" "$helper" -C /snapshot -cf - . | tar -tf - | tail -n +2) ]]
      "${tar_image[@]}" -i -v "$volume:/snapshot" "$helper" --xattrs --numeric-owner --same-owner \
        --same-permissions -C /snapshot -xf - <"restored/$type.tar"
      "${tar_image[@]}" -i -v "$volume:/snapshot:ro" "$helper" --xattrs --numeric-owner \
        -C /snapshot -df - <"restored/$type.tar" >/dev/null
    done
    ;;
  boot)
    target_owned
    offline
    sha256sum --check --status restored/manifest
    ./supabase start --workdir restored --network-id "$network" \
      --exclude imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor \
      >restored/start.log 2>restored/start.err
    ./supabase status --workdir restored -o json >restored/status.json 2>restored/status.err
    docker inspect --format '{{.Id}}' supabase_db_$target >restored/container.id
    [[ $(cat restored/container.id) != "$(cat container.id)" ]]
    ;;
  verify)
    target_owned
    offline
    [[ $(docker port supabase_kong_$target 8000) == 127.0.0.1:56841 ]]
    [[ $(docker port supabase_db_$target 5432) == 127.0.0.1:56842 ]]
    [[ $(docker inspect --format '{{.Id}}' supabase_db_$target) == "$(cat restored/container.id)" ]]
    for service in db storage; do
      [[ $(docker inspect --format '{{range .Mounts}}{{.Name}}{{end}}' "supabase_${service}_$target") == "supabase_${service}_$target" ]]
    done
    sha256sum --check --status restored/manifest
    ;;
  clean)
    target_owned
    if [[ -f restored/container.id ]]; then
      [[ $(docker inspect --format '{{.Id}}' supabase_db_$target) == "$(cat restored/container.id)" ]]
    fi
    ./supabase stop --workdir restored --project-id "$target" --no-backup >/dev/null 2>&1
    if docker network inspect "$network" >/dev/null 2>&1; then docker network rm "$network" >/dev/null; fi
    [[ -z $(docker ps --all --filter "name=$target" --quiet) && -z $(docker volume ls --filter "name=$target" --quiet) ]]
    rm -f -- restored/{db.tar,storage.tar,manifest,start.log,start.err,status.json,status.err,container.id,network.id}
    ;;
  *) exit 2 ;;
esac
