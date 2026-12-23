# Desenvolvimento Docker local

Esta configuração usa PostgreSQL 17 em um volume nomeado (`fhdod_postgres17_data`) e mantém a API e o banco inacessíveis fora de `127.0.0.1`. Ela não usa Supabase, não lê `.env`/`.env.development.local` e não importa os dumps do repositório.

## Pré-requisitos

- Docker Engine e Docker Compose v2;
- Node.js 22+ apenas para o modo híbrido e os testes executados no host;
- uma cópia local privada de `.env.docker`, criada a partir de `.env.docker.example`.

Preencha senhas locais fortes e um `JWT_SECRET` de ao menos 32 caracteres. Não reutilize credenciais ou URLs remotas.

## Modo B: API e PostgreSQL em containers

Os comandos abaixo foram validados sintaticamente com `docker compose config`; a execução dos containers requer acesso ao daemon Docker.

```bash
cp .env.docker.example .env.docker
# edite .env.docker e defina senhas/JWT_SECRET locais
docker compose --env-file .env.docker up -d --build db
docker compose --env-file .env.docker run --rm --build migrate
docker compose --env-file .env.docker up -d --build api
curl --fail http://127.0.0.1:3000/health
curl --fail http://127.0.0.1:3000/health/ready
```

O bootstrap aprovado roda somente quando o volume está vazio. A migration é deliberadamente um comando separado: antes de DDL, ela valida o ledger; não use `drizzle-kit push`. Para preparar o banco descartável de integração, execute também:

```bash
docker compose --env-file .env.docker run --rm --build -e MIGRATION_DATABASE=fhdod_test migrate
```

Depois, o modo híbrido pode apontar `.env.development.local` para `127.0.0.1:${POSTGRES_PORT}` e usar `npm run dev`. Os comandos `npm run dev`, `npm run migrate:local` e `npm run test:local` continuam aplicando seus guardas de destino loopback e de banco descartável.

## Operação e recuperação

```bash
# parar sem apagar dados
docker compose --env-file .env.docker stop
# reiniciar
docker compose --env-file .env.docker start
# logs e estado
docker compose --env-file .env.docker logs -f db api
docker compose --env-file .env.docker ps
# backup consistente (não grava senha no histórico)
docker compose --env-file .env.docker exec -T db pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB" > fhdod-local.backup
```

Não use `docker compose down -v`: isso remove o volume persistente. Para alterar imagem, execute `docker compose --env-file .env.docker pull db` e refaça os comandos de subida; o volume existente é preservado. Em conflito de porta, altere `POSTGRES_PORT` ou `API_PORT` em `.env.docker`, sem encerrar serviços externos.

## Verificações

```bash
docker compose --env-file .env.docker exec db pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"
docker compose --env-file .env.docker run --rm --build migrate node scripts/docker-migrate.mjs check
npm run typecheck
npm run lint
npm run build
npm run test:local
```

`migrate:check` não modifica schema. A suíte `test:local` só deve ser executada após preparar `fhdod_test`; ela exige o marcador descartável e recusa hosts remotos. Não execute `npm run migrate` simples com um `.env` que possa apontar para Supabase: use `migrate:local` no host ou o serviço `migrate`, cujo host é fixado como `db`.
