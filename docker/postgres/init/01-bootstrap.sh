#!/bin/sh
set -eu

# The official entrypoint executes this directory only for a new named volume.
# A populated volume is never imported, replaced, or reinitialized.
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 --file /bootstrap/FHDOD.sql
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=1 --set api_password="$POSTGRES_API_PASSWORD" <<'SQL'
ALTER ROLE fhdod_api PASSWORD :'api_password';
SQL
psql --username "$POSTGRES_USER" --dbname postgres --set ON_ERROR_STOP=1 <<SQL
CREATE DATABASE fhdod_test WITH TEMPLATE "$POSTGRES_DB" OWNER "$POSTGRES_USER";
ALTER DATABASE fhdod_test SET fhdod.disposable = 'true';
SQL
