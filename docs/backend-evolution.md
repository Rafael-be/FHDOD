# Indicadores, desistências e eventos em tempo real

## Analytics

`GET /api/analytics/overview` aceita os mesmos filtros de `GET /api/analytics/dashboard`, inclusive `sectorId` ou `sectorIds=1,2`. Exige `superuser` ou `sector_manager`. Retorna `{data:{consolidated,sectors}}`: `consolidated` é o dashboard calculado sobre todas as respostas selecionadas; `sectors` contém as métricas individuais por setor. A média de satisfação e o NPS são calculados no PostgreSQL a partir das respostas, sem média de médias. `consolidated.satisfaction` informa `responses`, `mean` e `positivePercentage`; cada item em `sectors` inclui `npsScore`.

`GET /api/analytics/dropouts` usa os mesmos filtros de período e setor. Retorna linhas `{sectorId,questionId,questionVersionId,count}` para sessões incompletas encerradas por fechamento, timeout ou reinício cuja última pergunta é conhecida. O período filtra `ended_at`. A consulta respeita o escopo do gestor.

O fechamento `POST /api/public/submissions/:sessionId/close` aceita opcionalmente `{questionId,questionVersionId}` no corpo. A pergunta deve pertencer ao formulário fixado na sessão. Sem esse corpo, o backend registra a última pergunta com resposta persistida; se nenhuma posição for conhecida, ela permanece nula. Repetir o fechamento não incrementa contagens. O timeout é reconciliado quando a rotina existente visita sessões vencidas. Sessões completas não entram nessa métrica. As colunas são adicionadas pela migration `0023_submission_dropout`.

Os indicadores administrativos usam cache em memória por instância com TTL de 30 minutos e limite de 128 chaves. A chave inclui operação, usuário, papel, filtros e setores autorizados. Requisições simultâneas compartilham a mesma Promise. O PostgreSQL envia `NOTIFY` após mudanças relevantes; todas as instâncias que atendem Analytics invalidam o cache. Se o listener não estiver disponível, as consultas seguem diretamente ao banco. Os relatórios manuais pedem dados frescos e não usam esse cache.

## TV Wall

`GET /api/public/tv-wall` e `GET /api/public/tv-wall/events` aceitam opcionalmente `sectorIds=1,2`. A seleção deve ser subconjunto da configuração autorizada. O resultado é agregado no PostgreSQL por `wallMetrics`, preservando arredondamento e mínimo de amostra. O cache local mantém até 64 combinações por 30 segundos; notificações do PostgreSQL o invalidam. Mudanças próximas são agrupadas por três segundos.

O endpoint `/events` usa SSE e envia `event: indicators` com o mesmo objeto `data` do endpoint HTTP como payload. Envia uma fotografia inicial em toda conexão ou reconexão. `: keepalive` é enviado a cada 25 segundos. Em falha de atualização, envia `event: refresh-error` e mantém a conexão para nova atualização. O frontend pode usar `EventSource` e substituir os indicadores ao receber cada evento.

## Ouvidoria

Os endpoints abaixo exigem cookie autenticado de `superuser`; alterações exigem CSRF:

- `GET /api/ombudsman/notifications`: `{data:{unseenCount,toastsEnabled}}`.
- `POST /api/ombudsman/notifications/seen`: zera apenas o contador do usuário e retorna o estado.
- `PUT /api/ombudsman/notifications/preferences` com `{toastsEnabled:boolean}`: altera a preferência sem desligar o contador.
- `GET /api/ombudsman/notifications/events`: SSE `event: notification`.

O primeiro evento SSE tem `{type:"ombudsman.recovery",count,grouped:false,recovery:true,toastsEnabled}`. Novos chamados produzem `type:"ombudsman.new"`; mudanças de status produzem `type:"ombudsman.updated"`. Esses eventos incluem `count`, `unseenCount`, `grouped`, `recovery:false` e `toastsEnabled`, sem corpo ou telefone do chamado. IDs repetidos são agrupados uma vez em janela de três segundos. O contador fica em `ombudsman_notification_state` e persiste durante desconexões. As migrations `0024` e `0025` adicionam notificações transacionais e o contador.

## Publicação compartilhada

Uma publicação que altera pergunta global ou compartilhada cria, na mesma transação, novos snapshots dos formulários publicados dos setores vinculados. As sessões já iniciadas continuam ligadas às versões anteriores. Rascunhos locais são preservados e sua base publicada é atualizada; versões compartilhadas sem edição local são avançadas para o texto novo. Um rascunho que tentou editar conteúdo compartilhado obsoleto recebe conflito explícito. Setores sem a pergunta não recebem novo formulário.
