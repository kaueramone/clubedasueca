#!/usr/bin/env bash
# Called over stdin from local-stack.cjs. Disjoint Docker names, loopback only.
set -euo pipefail
umask 077
export SUPABASE_TELEMETRY_DISABLED=true
name=sueca_gli_local29
network=sueca_gli_local29_loop
checksum=2938de97c4ee1d15de4affe9bfdac3dd665bc57d264f69101482133798f40e0a
if [[ $1 == start || $1 == start-mfa ]]; then
  [[ $(uname -m) == x86_64 ]]
  if docker network inspect "$network" >/dev/null 2>&1 ||
     [[ -n $(docker ps --all --filter "name=$name" --quiet) ]] ||
     [[ -n $(docker volume ls --filter "name=$name" --quiet) ]]; then
    echo "Dedicated Docker project already exists. Refusing to reuse its data." >&2
    exit 1
  fi
  d=$(mktemp -d /tmp/sueca-gli.XXXXXXXX)
  cd "$d"
  echo "SUECA_LOCAL_DIR=$d"
  if [[ -n $(command -v supabase) ]] && [[ $(supabase --version) == 2.81.3 ]]; then
    cp "$(command -v supabase)" ./supabase
  else
    curl -fsSL --retry 2 https://github.com/supabase/cli/releases/download/v2.81.3/supabase_linux_amd64.tar.gz -o supabase_linux_amd64.tar.gz
    echo "$checksum  supabase_linux_amd64.tar.gz" | sha256sum -c -
    tar -xzf supabase_linux_amd64.tar.gz supabase
  fi
  mkdir caso
  ./supabase init --workdir caso --yes </dev/null
  sed -i 's/^project_id = "caso"/project_id = "sueca_gli_local29"/;s/5432\([0-9]\)/5674\1/g;s|127.0.0.1:3000|127.0.0.1:3379|g' caso/supabase/config.toml
  grep -qx 'project_id = "sueca_gli_local29"' caso/supabase/config.toml
  if [[ $1 == start-mfa ]]; then
    sed -i '/^\[auth\.mfa\.totp\]$/,/^\[/ {s/^enroll_enabled = false$/enroll_enabled = true/;s/^verify_enabled = false$/verify_enabled = true/;}' caso/supabase/config.toml
    [[ $(grep -A2 '^\[auth\.mfa\.totp\]$' caso/supabase/config.toml | grep -c '_enabled = true$') == 2 ]]
  fi
  docker network create --driver bridge --opt com.docker.network.bridge.host_binding_ipv4=127.0.0.1 "$network"
  ./supabase start --workdir caso --network-id "$network" --exclude imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor >start.log 2>start.err
  ./supabase status --workdir caso -o json >status.json
  [[ $(docker port supabase_kong_sueca_gli_local29 8000) == 127.0.0.1:56741 ]]
  [[ $(docker port supabase_db_sueca_gli_local29 5432) == 127.0.0.1:56742 ]]
  docker inspect --format '{{.Id}}' supabase_db_sueca_gli_local29 >container.id
  docker ps --filter "name=$name" --format '{{.Image}} {{.Ports}}'
elif [[ $1 == stop ]]; then
  d=$2
  [[ "$d" =~ ^/tmp/sueca-gli\.[A-Za-z0-9]{8}$ && $(realpath "$d") == "$d" && -O "$d" ]]
  cd "$d"
  grep -qx 'project_id = "sueca_gli_local29"' caso/supabase/config.toml
  [[ $(docker inspect --format '{{.Id}}' supabase_db_sueca_gli_local29) == "$(cat container.id)" ]]
  [[ $(docker inspect -f '{{index .Config.Labels "com.supabase.cli.project"}}' supabase_db_sueca_gli_local29) == "$name" ]]
  ./supabase stop --workdir caso --project-id "$name" --no-backup
  if docker network inspect "$network" >/dev/null 2>&1; then docker network rm "$network"; fi
  rm -f -- sessions.json sessions.json.part status.json start.log start.err
else
  exit 2
fi
