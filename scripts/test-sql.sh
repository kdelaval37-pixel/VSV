#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
container="vsv-sql-${RANDOM}-$$"
upgrade="/tmp/${container}-upgrade.sql"
cleanup(){ rm -f "$upgrade"; docker rm -f "$container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
docker run --name "$container" -e POSTGRES_HOST_AUTH_METHOD=trust -d postgres:17-alpine >/dev/null
for attempt in {1..40}; do if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi; sleep .25; done
# Schéma Auth/Storage minimal pour vérifier les politiques PostgreSQL, sans contacter Supabase.
docker exec -i "$container" psql -U postgres -v ON_ERROR_STOP=1 < tests/sql/bootstrap.sql
for migration in supabase/migrations/*.sql; do
 if [[ "$migration" < "supabase/migrations/202610230001" ]]; then docker exec -i "$container" psql -U postgres -v ON_ERROR_STOP=1 < "$migration"; fi
done
node --input-type=module -e "import {upgradeSql} from './scripts/prepare-global.mjs';process.stdout.write(await upgradeSql());" > "$upgrade"
# Exécution réelle des nouvelles migrations groupées puis nouvelle exécution : aucun rejeu.
docker exec -i "$container" psql -U postgres -v ON_ERROR_STOP=1 < "$upgrade"
docker exec -i "$container" psql -U postgres -v ON_ERROR_STOP=1 < "$upgrade"
VSV_SQL_CONTAINER="$container" node tests/sql/bootstrap-admins.mjs
docker exec -i "$container" psql -U postgres -v ON_ERROR_STOP=1 < tests/sql/access.sql
docker exec -i "$container" psql -U postgres -v ON_ERROR_STOP=1 < tests/sql/hub.sql

VSV_SQL_CONTAINER="$container" node tests/sql/concurrency.mjs
VSV_SQL_CONTAINER="$container" node tests/sql/association.mjs
VSV_SQL_CONTAINER="$container" node tests/sql/association-account.mjs
# Rehearse the production wrapper against populated, disposable data.
node --input-type=module -e "import {upgradeProductionSql} from './scripts/prepare-production.mjs';process.stdout.write(await upgradeProductionSql());" > "$upgrade"
docker exec -i "$container" psql -U postgres -v ON_ERROR_STOP=1 < "$upgrade"
# A change to an existing amount or payload must roll back the entire transaction.
if sed '/^do [$]verify[$] begin/i update public.vsv_operations set payload=payload || '\''{"production_rehearsal":true}'\''::jsonb where not deleted;' "$upgrade" |
 docker exec -i "$container" psql -U postgres -v ON_ERROR_STOP=1 >/dev/null 2>&1; then
  echo 'La protection de conservation aurait dû annuler la transaction.'
  exit 1
fi
test "$(docker exec "$container" psql -U postgres -Atq -c "select count(*) from public.vsv_operations where payload ? 'production_rehearsal'")" = 0
echo 'Transaction de production répétée sur données fictives ; modification des données rejetée.'
if [[ "${VSV_ASSOCIATION_BROWSER:-0}" == 1 ]]; then
 VSV_SQL_CONTAINER="$container" node tests/browser/association-compiled.mjs
fi
# Restaurer un instantané réel dans une deuxième base du conteneur jetable.
docker exec "$container" createdb -U postgres vsv_association_recovery
docker exec "$container" sh -ec 'pg_dump -U postgres -Fc postgres | pg_restore -U postgres --exit-on-error -d vsv_association_recovery'
for database in postgres vsv_association_recovery; do
 snapshot=$(docker exec "$container" psql -U postgres -d "$database" -tA -v ON_ERROR_STOP=1 -c "
 select jsonb_build_object(
  'items',(select jsonb_agg(i order by id) from public.vsv_association_items i),
  'electors',(select jsonb_agg(e order by item,member) from public.vsv_association_electors e),
  'votes',(select jsonb_agg(b order by item,member) from public.vsv_association_ballots b),
  'reads',(select jsonb_agg(r order by actor,event) from public.vsv_association_read r),
  'dismissals',(select jsonb_agg(d order by actor,event) from public.vsv_association_dismissals d),
  'links',(select jsonb_agg(l order by actor) from public.vsv_association_links l),
  'colors',(select jsonb_agg(c order by actor) from public.vsv_personal_appearance c),
  'link_alerts',(select jsonb_agg(a order by actor) from public.vsv_association_link_alerts a),
  'terms',(select jsonb_agg(t order by id) from public.vsv_association_terms t),
  'files',(select jsonb_agg(f order by id) from public.vsv_association_files f));")
 if [[ "$database" == postgres ]]; then original_snapshot="$snapshot"; else [[ "$original_snapshot" == "$snapshot" ]]; fi
done
echo "Restauration PostgreSQL isolée : mêmes mandats, dossiers, listes électorales, bulletins, pièces et lectures."
