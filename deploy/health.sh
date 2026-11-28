#!/usr/bin/env bash
set -euo pipefail

project=/opt/personal-cloud/projects/study-atlas
compose=(docker compose --project-name study-atlas --env-file "$project/.env" -f "$project/source/deploy/compose.yml")
uptime
free -m
df -h /
docker stats --no-stream --format '{{.Name}} CPU={{.CPUPerc}} memory={{.MemUsage}}'
curl --fail --silent --show-error --max-time 10 http://127.0.0.1:8080/api/health
curl --fail --silent --show-error --max-time 10 http://127.0.0.1:3200/api/health
for service in database student admin worker; do
  id=$("${compose[@]}" ps -q "$service")
  test -n "$id" && test "$(docker inspect --format '{{.State.Health.Status}}' "$id")" = healthy ||
    { echo "Study Atlas service unhealthy: $service" >&2; exit 1; }
done
percent=$(df --output=pcent / | tail -n 1 | tr -dc '0-9')
((percent < 85)) || { echo "Study Atlas disk reaches 85 percent usage" >&2; exit 1; }
