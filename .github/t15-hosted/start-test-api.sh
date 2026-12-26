#!/usr/bin/env bash
set -euo pipefail

backend_checkout="$(cd "${1:?Pass the backend checkout directory}" && pwd)"
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
expected_commit=902b5a0f414c29baadf3d7436e384b95acaf7718
expected_tree=088ad0aa3e494699584f932bf939f719a8587632
api_port="${TEST_API_PORT:-7213}"
api_url="http://127.0.0.1:$api_port"
run_dir="$(mktemp -d "${RUNNER_TEMP:-/tmp}/t15-live-catalog.XXXXXX")"
mysql_name="t15-catalog-mysql-$(openssl rand -hex 6)"
root_password="$(openssl rand -hex 24)"
app_password="$(openssl rand -hex 24)"
signing_key="$(openssl rand -hex 32)"
api_pid=""

cleanup_failed_start() {
  local code=$?
  if (( code != 0 )); then
    if [[ -f "$run_dir/backend.log" ]]; then tail -60 "$run_dir/backend.log"; fi
    if [[ -n "$api_pid" ]]; then kill "$api_pid" 2>/dev/null || true; fi
    docker logs --tail 30 "$mysql_name" 2>&1 || true
    docker rm -f "$mysql_name" >/dev/null 2>&1 || true
  fi
}
trap cleanup_failed_start EXIT

test "$(git -C "$backend_checkout" rev-parse HEAD)" = "$expected_commit"
test "$(git -C "$backend_checkout" rev-parse 'HEAD^{tree}')" = "$expected_tree"
test -z "$(git -C "$backend_checkout" status --porcelain --untracked-files=no)"
git -C "$backend_checkout" log -1 --format='backend commit=%H tree=%T'

if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
  printf '::add-mask::%s\n' "$root_password" "$app_password" "$signing_key"
fi

docker run -d --rm --name "$mysql_name" \
  --publish 127.0.0.1::3306 \
  --env "MYSQL_ROOT_PASSWORD=$root_password" \
  --env MYSQL_DATABASE=t15_catalog \
  --env MYSQL_USER=t15_catalog \
  --env "MYSQL_PASSWORD=$app_password" \
  mysql:8.0.46 >/dev/null

mysql_ready=false
for (( tick=0; tick<75; tick++ )); do
  if docker exec -e "MYSQL_PWD=$root_password" "$mysql_name" \
    mysql --protocol=tcp -h 127.0.0.1 -uroot --batch --skip-column-names -e 'SELECT 1' >/dev/null 2>&1; then
    mysql_ready=true
    break
  fi
  sleep 2
done
if [[ "$mysql_ready" != true ]]; then
  printf 'Disposable MySQL did not become ready\n' >&2
  exit 1
fi
mysql_port="$(docker port "$mysql_name" 3306/tcp | cut -d: -f2)"
{
  cat "$backend_checkout/tests/cafedebug.backend.api.integration.test/Fixtures/Schema/catalog.sql"
  printf '\n'
  cat "$script_dir/episode-210.sql"
} | docker exec -i -e "MYSQL_PWD=$root_password" "$mysql_name" \
  mysql -uroot --default-character-set=utf8mb4 t15_catalog

(
  cd "$backend_checkout"
  dotnet restore cafedebug-backend.api.sln -p:NuGetAudit=true -p:NuGetAuditMode=all \
    -warnaserror:NU1900,NU1903,NU1904
  dotnet build cafedebug-backend.api.sln --no-restore --configuration Release
  dotnet publish src/cafedebug-backend.api/cafedebug-backend.api.csproj \
    --no-build --no-restore --configuration Release --output "$run_dir/api"
)

(
  cd "$run_dir/api"
  exec nohup dotnet cafedebug-backend.api.dll \
    --environment=IntegrationTests \
    "--urls=$api_url" \
    "--ConnectionStrings:CafedebugConnectionStringMySQL=Server=127.0.0.1;Port=$mysql_port;Database=t15_catalog;User ID=t15_catalog;Password=$app_password;SslMode=None;Connection Timeout=5" \
    --JwtSettings:Issuer=t15-catalog-test \
    --JwtSettings:Audience=t15-catalog-test \
    "--JwtSettings:SigningKey=$signing_key" \
    --JwtSettings:ValidForMinutes=15 \
    --JwtSettings:RefreshTokenValidForMinutes=1440 \
    --Storage:AWS:S3:Bucket=t15-catalog-test \
    --Storage:AWS:S3:BaseUrl=https://storage.invalid/t15-catalog-test \
    --Storage:AWS:S3:Region=us-east-1
) > "$run_dir/backend.log" 2>&1 </dev/null &
api_pid=$!

api_ready=false
for (( tick=0; tick<40; tick++ )); do
  if curl --silent --fail --max-time 3 "$api_url/health/ready" > "$run_dir/health.json"; then
    api_ready=true
    break
  fi
  if ! kill -0 "$api_pid" 2>/dev/null; then break; fi
  sleep 2
done
if [[ "$api_ready" != true ]]; then
  printf 'Hosted API failed readiness against the disposable catalog\n' >&2
  exit 1
fi

slug=ep-210-produto-alem-das-features-o-que-todo-dev-precisa-entender-com-erika-oliveira
curl --silent --show-error --fail --max-time 15 "$api_url/api/v1/public/episodes?page=1&pageSize=7" > "$run_dir/list.json"
curl --silent --show-error --fail --max-time 15 "$api_url/api/v1/public/episodes/$slug" > "$run_dir/detail.json"
python3 - "$run_dir" "$slug" "$expected_commit" "$expected_tree" <<'PY'
import json
from pathlib import Path
import sys

folder, slug, commit, tree = sys.argv[1:]
folder = Path(folder)
health = json.loads((folder / "health.json").read_text())
catalog = json.loads((folder / "list.json").read_text())
detail = json.loads((folder / "detail.json").read_text())

assert health["status"] == "Healthy", health
assert catalog["totalCount"] == 1, catalog["totalCount"]
entry, = catalog["items"]
assert entry["number"] == detail["number"] == 210, (entry["number"], detail["number"])
assert entry["slug"] == detail["slug"] == slug
assert entry["category"]["key"] == detail["category"]["key"] == "carreira"
expected_omny = "https://omny.fm/shows/caf-debug-seu-podcast-de-tecnologia/197-produto-al-m-das-features-o-que-todo-dev-precisa-entender-com-erika-oliveira"
assert entry["url"] == detail["url"] == expected_omny
for item in (entry, detail):
    assert item.get("audioUrl") is None and item.get("durationSeconds") is None
    guest, = item["guests"]
    assert guest["id"] == 4 and guest["name"] == "Reginaldo"
guest, = detail["guests"]
assert (guest["jobTitle"], guest["company"]) == ("Developer", "Builders")
print(json.dumps({
    "backendCommit": commit,
    "backendTree": tree,
    "ready": health["status"],
    "apiList": "200; Episode 210; nullable AudioUrl/duration; public Omny URL",
    "apiDetail": "200; same slug and Omny URL; guest role and company",
    "data": "repository integration schema plus one published public catalog record",
}, ensure_ascii=False))
PY

printf 'Hosted test API ready at %s\n' "$api_url"
if [[ -n "${GITHUB_ENV:-}" ]]; then
  printf 'T15_BACKEND_URL=%s\nT15_BACKEND_LOG=%s\nT15_BACKEND_PID=%s\nT15_MYSQL_CONTAINER=%s\n' \
    "$api_url" "$run_dir/backend.log" "$api_pid" "$mysql_name" >> "$GITHUB_ENV"
fi
