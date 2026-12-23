# Indicadores, pesquisa pública e TV Wall

## Auditoria e impacto de integração

Base auditada em 25/11/2026, `origin/develop` em `a2fb9ef`, com a pesquisa por primeira resposta integrada pelo PR #10. A consulta de preparação ao GitHub encontrou zero PRs abertos. O formulário vigente vem de `sector_current_forms`. Cada tentativa guarda a versão publicada e a faixa histórica da planilha, quando identificada. O GET público consulta o formulário sem criar sessão.

| Contrato | Impacto para o consumidor |
|---|---|
| Pular | A API já aceitava `skipped` com nota nula no POST inicial e no individual. Use a mesma tentativa em reenvios. |
| Encerrar | **Mudança incompatível em dois estados.** Antes, `close` retornava 200 para uma sessão completa ou vencida. Agora a conclusão já confirmada retorna 409 `SUBMISSION_COMPLETED`. O vencimento retorna 410 `SUBMISSION_EXPIRED`. Um fechamento voluntário válido continua retornando 200 em reenvios, inclusive após o prazo original. |
| Iniciadas e séries | A unidade passa de qualquer linha de sessão para uma sessão com pelo menos uma avaliação válida. Os totais históricos podem diminuir. Uma tentativa que só confirmou pulos preserva o progresso mas ainda não entra no denominador. Ao receber a primeira nota, passa a contar no período de criação da tentativa. |
| NPS | A consulta anterior já calculava a diferença entre promotores e detratores usando respostas individuais. O JOIN do snapshot tem chave única por formulário e pergunta. A leitura legada usa apenas sessões sem versão de formulário. A implementação acrescenta seleção múltipla e valida a escala inclusive no histórico. |
| Frontend inspecionado | No checkout local de `FHDOD-front`, `AnalyticsPage.tsx` exibe `data.nps.value` com até uma casa decimal. O cliente consultado enviava no máximo um setor. Não foi reproduzido crescimento indevido por soma de NPS no código auditado. Para o rótulo “NPS médio”, exiba o valor do servidor arredondado a inteiro. |
| Ouvidoria | O dashboard retornava contagens de manifestações a gestores. Agora `ombudsman` é `[]` para esse perfil. O frontend deve ocultar o indicador para gestores. Lista, detalhe, alteração de status e auditoria administrativa exigem superusuário. A rota pública de registro continua exigindo consentimento. Não há rota administrativa de exportação ou atribuição de manifestação no inventário auditado. |

## Definições das métricas

O dashboard usa `started_at` para incluir sessões no intervalo semiaberto `[from,to)`, inclusive quando a conclusão ocorre depois. As contagens e respostas refletem o estado persistido no momento da leitura. Uma avaliação válida tem status `answered`, nota inteira e valor dentro da escala do snapshot. Entram avaliações de pesquisas parciais e completas. Um pulo só participa da contagem explícita `questions[].skipped`.

- **NPS** = `100 × (promotores − detratores) / respostas NPS válidas`. O campo `is_nps` do snapshot identifica a escala 0–10, inclusive em overrides setoriais. Os grupos são 9–10, 7–8 e 0–6. As respostas dos setores selecionados compartilham um denominador. Sem avaliações NPS, `value=null`. A distribuição de notas comuns usa a escala 1–5.
- **Conclusão** = `100 × complete / started`. **Não conclusão** = `100 × incomplete / started`. As taxas são `null` com denominador zero. `incomplete = started − complete`. A classificação “em andamento” exige sessão incompleta, sem encerramento, com prazo vigente. `endedOrExpired` inclui encerramento antecipado, reinício ou vencimento, inclusive antes da reconciliação. `unknownDeadline` preserva sessões legadas abertas sem prazo conhecido. Esses três grupos somam `incomplete`. O campo anterior `closedIncomplete` informa quantas já têm `ended_at` e se sobrepõe a `endedOrExpired`. Um gráfico binário deve rotular o grupo inteiro como “não concluídas”.
- **Turnos** usam `submission_sessions.shift_range_id`, escolhido na criação via planilha e horário hospitalar. A associação sobrevive à troca de planilha e à virada da meia-noite. Cada faixa tem ID próprio, inclusive quando duas faixas têm o mesmo nome. Retornam faixas vigentes, inclusive zeradas, e faixas históricas com conclusões no período. `percentage = 100 × completed / soma das conclusões classificadas`, `null` se essa soma for zero. `sum(shifts[].completed) + unclassifiedCompleted = sessions.complete`. A seleção explícita de uma faixa restringe todo o relatório a ela.
- **Perguntas globais** têm `questions.scope='all_sectors'` no catálogo. A identidade é `questionId`, a linha comparável usa também `questionVersionId` e a escala de `isNps`. A resposta separa publicações vigentes por setor ativo e resultados históricos no período. Um setor pode aparecer em ambas as listas. O snapshot preserva versão, texto e escala. O escopo do catálogo é consultado hoje, pois os snapshots não armazenam uma cópia de `scope`. A distribuição conta avaliações por nota e calcula sua porcentagem sobre as avaliações da mesma linha ou do mesmo setor. A média é aritmética. O modelo publicado contém apenas notas. Não há limiar institucional cadastrado para classificar uma nota como “satisfeito”.
- **Participação** permanece indisponível. A base de avaliações não informa quantos pacientes foram atendidos e nunca responderam.

## Persistência, desempenho e publicação

A migration versionada `0018_tv_wall_configuration.sql` cria uma configuração única JSONB e a inicia com a exibição vazia. O runtime recebe SELECT e UPDATE da coluna de configuração com RLS. O HTTP autoriza alterações por perfil e CSRF. A prontidão da API verifica a tabela e os grants. Para publicar, aplique a migration 0018, publique o backend e valide o PUT e os dois GETs da TV e a revalidação do formulário público. Em seguida valide ou publique o frontend. O formulário e o modal da Ouvidoria podem reutilizar `data.sectorName`. Renomear o setor invalida o ETag mesmo mantendo a versão das perguntas. A reversão do código pode manter a tabela. Sua remoção física demanda preservar a configuração, retirar o backend dependente e coordenar a reversão do ledger pelo processo de migrations.

A leitura da TV consulta a configuração a cada requisição. O resultado agregado fica em memória por até 30 segundos por processo, identificado pela configuração completa. Chamadas simultâneas para a mesma chave compartilham a consulta em andamento. Notificações de avaliações nos setores publicados invalidam o cache e atualizam o SSE; uma alteração de configuração também é observada na próxima leitura, inclusive em outra instância. Respostas HTTP usam `Cache-Control: no-store`.

Cada indicador público considera somente os setores configurados e a janela móvel de `periodDays` dias até o instante da consulta, incluindo hoje em `America/Sao_Paulo`. A TV Wall não aplica limiar mínimo de amostra: uma resposta NPS válida já produz a média NPS e a classificação; categorias vazias recebem 0%. A média NPS é a média aritmética das notas válidas de 0 a 10, calculada sem arredondamento intermediário e apresentada com uma casa decimal. O índice NPS tradicional do Analytics administrativo não muda. Sem sessões ou respostas elegíveis, a taxa de conclusão, a média NPS e a classificação são `null` com `no_data`.

`totalEvaluations` conta cada sessão concluída uma vez quando `ended_at` está na janela e existe ao menos uma nota válida no snapshot do formulário (ou no registro legado). Sessões incompletas e conclusões fora da janela não entram. `evaluationTrend` retorna `{date,count}` para cada data civil de São Paulo interceptada pela janela, em ordem cronológica, inclusive dias vazios e o dia atual. O total e a série retornam zero com `available` quando não há conclusões. Esta é a diferença intencional para `completionRate` e `npsMean`: esses dois indicadores mantêm a coorte por `started_at`, enquanto volume e evolução usam o instante da conclusão. Todos aplicam os mesmos setores publicados e os limites temporais exatos `[from,to)`.

O payload público contém apenas agregados, sem listas de setores, textos ou identificadores de sessão. **Risco de privacidade:** como a TV Wall é pública, amostras pequenas, totais e pontos diários podem permitir inferir a resposta ou participação de uma pessoa quando o público conhece o contexto da avaliação. Esta é uma decisão explícita de produto; nenhuma resposta individual ou dado pessoal é incluído no payload. As regras de privacidade das demais áreas permanecem distintas.

O endpoint público do TV Wall usa o limitador compartilhado `tv-wall-public`, com padrão de 120 requisições por minuto por IP e configuração por `RATE_LIMIT_TV_WALL_PER_IP` (30–2000). Redis é usado quando habilitado; indisponibilidade do Redis usa o fallback local existente. O excesso retorna 429 `TV_WALL_RATE_LIMITED`.

As consultas filtram o período e o escopo antes da agregação. As chaves de snapshot e os caminhos mutuamente exclusivos de histórico evitam multiplicar avaliações. A consulta de perguntas globais roda apenas quando solicitada e a TV usa uma consulta própria sem Ouvidoria. Na amostra local de 338 sessões, o mês de maior volume tinha 323. Uma execução de `EXPLAIN (ANALYZE, BUFFERS)` mediu 0,85 ms no dashboard, 0,38 ms em perguntas globais e 0,18 ms nos agregados da TV, excluindo planejamento e rede. Essas medições descrevem um banco pequeno e aquecido. Não foram adicionados índices.

## Validação e entrega local

Branch `feature/analytics-and-tv-wall-backend`, base `origin/develop@a2fb9ef`. Typecheck, ESLint e build aprovados. A suíte completa passou com **66 suítes e 244 testes**, todos executados, incluindo PostgreSQL real, autorização HTTP, concorrência, retenção e auditoria. O teste de ponta a ponta usa a API pública para pular, confirmar uma nota e encerrar a sessão. Depois verifica os contadores pelo dashboard autenticado. O ledger foi validado no banco descartável de loopback. A integração externa e a carga de produção ficaram fora desta validação.

Os commits de implementação e verificação estão abaixo. O último commit da entrega registra esta documentação e o OpenAPI.

```text
5fa684b fix(submissions): distinguish voluntary closure from completion and expiry
11c71d0 feat(analytics): pool valid sector scores and measure rated survey cohorts
098d0e5 feat(analytics): report completion by historical shift range
8bc04c6 feat(analytics): compare published global question versions by sector
54aa82f test(auth): enforce ombudsman scope on details and statistics
2b32477 feat(tv-wall): publish configured privacy-filtered aggregate indicators
0e20c43 fix(submissions): evaluate session deadlines after acquiring locks
4eefecc test(analytics): verify typed reports and public survey lifecycle end to end
```

Arquivos alterados desde a base:

```text
docs/analytics-and-tv-wall.md
docs/analytics.md
docs/public-survey-session-optimization.md
src/app.ts
src/db/migrations/0018_tv_wall_configuration.sql
src/db/migrations/meta/_journal.json
src/db/schema/baseline.ts
src/docs/analytics.openapi.ts
src/docs/openapi.ts
src/modules/analytics/analytics.repository.ts
src/modules/analytics/analytics.routes.ts
src/modules/analytics/analytics.service.ts
src/modules/analytics/analytics.types.ts
src/modules/analytics/tv-wall.routes.ts
src/modules/analytics/tv-wall.service.ts
src/modules/health/health.repository.ts
src/modules/submissions/submission.repository.ts
src/modules/submissions/submission.service.ts
src/server.ts
tests/analytics/analytics.http.test.ts
tests/analytics/analytics.integration.test.ts
tests/analytics/tv-wall.http.test.ts
tests/auth/runtime-rls-policies.integration.test.ts
tests/db/migration-integrity.test.ts
tests/ombudsman/ombudsman.http.test.ts
tests/submissions/form-draft.integration.test.ts
tests/submissions/form-publication.integration.test.ts
tests/submissions/submission.concurrency.integration.test.ts
tests/submissions/submission.first-answer.test.ts
tests/submissions/submission.integration.test.ts
tests/submissions/submission.shift-sheet-v2.integration.test.ts
tests/submissions/submission.skip-close.http.integration.test.ts
```

## Frontend Integration Contract

Todos os caminhos abaixo incluem o prefixo `/api`. Sucessos com corpo usam `{"data":...}`; erros usam `{"error":{"code":"...","message":"..."}}`. Decida o fluxo pelo código. Os tipos do dashboard e da satisfação estão em `src/modules/analytics/analytics.types.ts`. A especificação navegável fica em `/api-docs`.

### Pesquisa pública

| Método e caminho | Entrada | Sucesso |
|---|---|---|
| GET `/api/public/sectors/{sectorId}/current-form` | ID positivo. `If-None-Match` opcional | 200 com `{sectorId,sectorName,formVersionId,questions}`, ou 304 sem corpo. Cada pergunta fornece `questionId,questionVersionId,position,text,questionKind,isNps,required,options,minScore,maxScore`. |
| POST `/api/public/sectors/{sectorId}/submissions` | JSON `{formVersionId,attemptId,capability,answer}`. Gere um UUID para `attemptId` e 32 bytes aleatórios em base64url para `capability`. Use a primeira pergunta em ordem de posição. | 201 com `{capability:{sessionId,token},session:{id,sectorId,formVersionId,expiresAt,shiftSheetVersionId,shiftRangeId},answer,replayed:false}`. Um reenvio idêntico retorna 200 com `replayed:true`. Campos de turno e `answer.replayed` podem estar ausentes no reenvio. A confirmação de criação reexibida não reabre a sessão. |
| POST `/api/public/submissions/{sessionId}/answers` | Cabeçalho `x-session-capability: <token>`, UUID na URL e JSON da próxima pergunta | 200 com `{sessionId,status,answered,expiresAt,replayed}`. `status` vale `incomplete` ou `complete`. `answered:false` confirma o pulo. |
| POST `/api/public/submissions/{sessionId}/close` | Mesmo cabeçalho, sem corpo | 200 com `{"data":{"sessionId":"<uuid>","status":"closed"}}`. O cliente pode descartar a tentativa depois dessa confirmação. |
| POST `/api/public/submissions/{sessionId}/refresh` | Mesmo cabeçalho, sem corpo | 200 com `{expiresAt,refreshesUsed,refreshesRemaining}`. Até três extensões explícitas por sessão ativa. |
| POST `/api/public/submissions/{sessionId}/restart` | Mesmo cabeçalho, sem corpo | 201 com o formulário vigente (`sectorId,formVersionId,questions,etag`). Fecha a tentativa ativa. A próxima começa no POST inicial com novos identificadores. |

Para pular a pergunta opcional retornada pelo servidor, envie os dois IDs recebidos e o seguinte formato, tanto no campo inicial `answer` quanto no POST individual.

```json
{"questionId":12,"questionVersionId":31,"status":"skipped","score":null}
```

Uma nota usa `{"questionId":12,"questionVersionId":31,"status":"answered","score":4}`. Não envie nota sentinela, não omita a propriedade `score` e não pule localmente para a pergunta seguinte antes da confirmação. A primeira confirmação grava sessão e progresso atomicamente com prazo inicial de três minutos. Cada confirmação nova seguinte define dois minutos a partir da confirmação. Um reenvio idêntico durante a sessão ativa preserva a linha e o prazo. Alterar uma nota ou converter pulo em nota é conflito. Cada operação usa o snapshot fixo da sessão, mesmo após republicação.

A última confirmação em ordem conclui a sessão. Um fechamento voluntário preserva as respostas existentes e o status persistido `incomplete`. Se a última resposta e o encerramento chegam juntos, a operação que obtém o lock primeiro define o resultado. Se a conclusão vencer, trate `SUBMISSION_COMPLETED` como conclusão. Se o fechamento vencer, uma nova resposta recebe `SUBMISSION_CLOSED`. Antes de ter uma sessão, sair do formulário requer apenas fechar a interface.

| HTTP | Códigos relevantes | Ação |
|---|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_JSON`, `INVALID_ANSWER`, `INVALID_ANSWER_SCORE`, `QUESTION_NOT_SKIPPABLE` | Corrigir IDs, formato, nota ou uso de pulo. Pular exige pergunta de setor opcional. |
| 403 | `SUBMISSION_CAPABILITY_INVALID` | Falta a capability correta desta sessão. Um UUID desconhecido com capability arbitrária também é negado. |
| 404 | `SECTOR_NOT_FOUND`, `SUBMISSION_QUESTION_NOT_FOUND`, `SUBMISSION_NOT_FOUND` | Verificar setor, identidade e versão da pergunta ou disponibilidade do snapshot. |
| 409 | `FORM_VERSION_CHANGED`, `FORM_NOT_PUBLISHED`, `FORM_INCOMPLETE`, `SHIFT_AMBIGUOUS` | Na criação, recarregar o formulário se a versão mudou. Configuração incompleta ou turno ambíguo exigem correção administrativa. |
| 409 | `QUESTION_OUT_OF_SEQUENCE`, `ANSWER_ALREADY_CONFIRMED`, `SUBMISSION_CONFLICT` | Respeitar a ordem e preservar os IDs, a capability e o conteúdo originais ao repetir a tentativa. |
| 409 | `SUBMISSION_CLOSED`, `SUBMISSION_COMPLETED`, `SUBMISSION_REFRESH_LIMIT` | Encerramento já efetivado impede novas respostas e renovações. O limite de renovações mantém o prazo vigente. |
| 410 | `SUBMISSION_EXPIRED` | Exibir expiração. Em `answers` e `refresh`, uma sessão já reconciliada pode retornar `409 SUBMISSION_CLOSED`. |
| 429 | `SUBMISSION_RATE_LIMITED` | Aguardar antes de repetir o mesmo comando. |

### Indicadores administrativos

GET `/api/analytics/dashboard` e GET `/api/analytics/global-questions` exigem cookie `access_token` de superusuário ou gestor com senha definitiva. Envie `from` e `to` em ISO 8601 com offset, intervalo crescente de até 366 dias. Uma consulta de dois setores pode usar `?from=2026-11-01T03:00:00Z&to=2026-12-01T03:00:00Z&sectorIds=2,7`. Use `sectorId` para um setor ou `sectorIds` para até 200 IDs distintos. A ausência desses filtros seleciona todos os setores autorizados. `shiftRangeId` filtra uma faixa histórica exata; `shiftName` aceita `Madrugada`, `Dia` ou `Noite` e agrega faixas históricas com esse nome. Use somente um desses filtros de turno por consulta. Um único setor solicitado fora do escopo do gestor invalida a solicitação inteira.

### Agregados para os painéis de qualidade

Os três endpoints abaixo reutilizam o mesmo intervalo `[from,to)`, filtros e cookie do dashboard. O gestor só recebe setores com vínculo ativo; um `sectorId` fora desse escopo retorna 403. Todos retornam `Cache-Control: no-store` e não incluem dados pessoais.

- `GET /api/analytics/heatmap`: `data` é uma lista por setor ativo autorizado com `sectorId`, `satisfactionMean`, `npsMean`, `positivePercentage`, `completionRate`, `responses`, `npsResponses`, `started` e `completed`. As médias são `avg(score)` de respostas válidas não NPS (1–5) e NPS (0–10), respectivamente. O percentual positivo é `100 × notas 4 ou 5 / respostas comuns`; a conclusão é `100 × sessões completas / sessões iniciadas`. Sessões são contadas antes do join com respostas. Sem denominador, médias e percentuais são `null`; contagens são zero.
- `GET /api/analytics/questions/distribution`: exige `sectorId`. `data` contém `sectorId`, `formVersionId` e `questions` ordenadas por `position`. Cada pergunta comum do formulário vigente contém `questionId`, `questionVersionId`, `text`, `position`, `mean`, `responses`, `skipped` e `distribution` com todas as notas de 1 a 5; faixas vazias têm `responses: 0`. Respostas históricas só contam quando a identidade e a versão da pergunta coincidem exatamente com o snapshot vigente. Sem respostas, `mean` é `null`. Setor sem formulário publicado retorna `FORM_NOT_PUBLISHED` (404).
- `GET /api/analytics/questions/critical`: aceita `limit=3` ou `limit=5` (padrão 5). `data` contém `minimumResponses` e `items` com `sectorId`, `questionId`, `questionVersionId`, `text`, `mean` e `responses`. Cada item representa uma pergunta vigente em um setor; textos iguais não são fundidos. Inclui perguntas locais e globais, exclui NPS e ordena por média crescente, depois maior amostra. O limiar mínimo é configurável por `ANALYTICS_MIN_RESPONSES` (inteiro de 1 a 1000; padrão técnico 5). Itens abaixo do limiar não entram no ranking. Esse padrão não representa uma política clínica oficial.

O frontend da branch `feature/analytics-tv-wall-frontend` ainda lê o mapa a partir de `dashboard.sectors`, a distribuição a partir de `global-questions` e o ranking a partir de `dashboard.questions`. Para consumir estes agregados, deve chamar os novos endpoints com o mesmo período e filtros aplicados; a distribuição deve ser requisitada somente com um setor selecionado. Os tipos de resposta estão em `analytics.types.ts`. A tela deve usar `minimumResponses` e `items` do ranking em vez de recalcular o Top 3/5 localmente.

O dashboard retorna estes campos em `data`.

| Campo | Forma JSON |
|---|---|
| `sessions` | Objeto com inteiros `started,complete,incomplete,closedIncomplete,inProgress,endedOrExpired,unknownDeadline` e percentuais `completionRate,nonCompletionRate` numéricos ou nulos. |
| `nps` | `{responses,detractors,passives,promoters,value}`. Contagens inteiras e índice numérico ou nulo. |
| `shifts`, `unclassifiedCompleted` | Lista de `{id,name,sector_id,completed,percentage}` e inteiro de conclusões sem turno. |
| `questions`, `distribution` | Listas de `{question_id,question_version_id,is_nps,responses,skipped,mean}` e `{is_nps,score,responses}`. `mean` é nulo sem notas comuns. |
| `daily`, `dailyAnswers`, `sectors` | Listas de `{day,started,complete}`, `{day,mean,nps_responses,nps}` e `{sector_id,started,complete}`. Dias usam `YYYY-MM-DD` em São Paulo. Séries incluem dias com registros. |
| `ombudsman` | Lista de `{sector_id,ticket_type,status,tickets}` para superusuário. Período aplicado a `occurred_at`. Gestores recebem lista vazia. |
| Metadados | `responseRate:null`, `teamAttributionAvailable:false`, `timeZone:"America/Sao_Paulo"` e `privacyNotice` textual. |

A consulta de perguntas globais aceita ainda `questionId` opcional. Retorna em `data` uma lista de `{questionId,questionVersionId,text,isNps,publishedSectorIds,responses,mean,distribution,sectors}`. Cada item de `distribution` tem `{score,responses,percentage}`. Cada item de `sectors` tem `{sectorId,responses,mean,distribution}` e indica avaliações históricas no recorte. `publishedSectorIds` descreve a publicação **hoje**, independentemente das datas e do turno. Para uma versão vigente sem avaliações, espere `responses:0, mean:null, distribution:[], sectors:[]`. Para uma versão histórica sem publicação vigente, espere `publishedSectorIds:[]`. Uma pergunta fora do escopo retorna lista vazia.

Erros de consulta incluem 400 `VALIDATION_ERROR`, 401 `UNAUTHENTICATED` e 403 `FORBIDDEN` ou `PASSWORD_CHANGE_REQUIRED`. O limite administrativo pode retornar 429 `ADMIN_RATE_LIMITED`.

### TV Wall

| Método e caminho | Permissão e entrada | Resposta |
|---|---|---|
| GET `/api/tv-wall/config` | Cookie de superusuário | 200 com a configuração em `data`. |
| PUT `/api/tv-wall/config` | Cookie de superusuário e cabeçalho `x-csrf-token`. Envie a configuração completa em JSON | 200 com a configuração persistida em `data`. A última escrita confirmada define a configuração. |
| GET `/api/public/tv-wall` | Somente leitura, sem filtros públicos; `sectorIds` retorna 400. A televisão pode usar `credentials:"omit"` | 200 com `{periodDays,refreshSeconds,indicators:[{id,value,status}]}` em `data`, na ordem configurada. |

A configuração inicial é `{"indicators":[],"sectorIds":[],"periodDays":7,"refreshSeconds":60}`. Os indicadores aceitos para novas gravações são `completionRate`, `npsMean`, `npsGroups`, `totalEvaluations` e `evaluationTrend`. Configurações persistidas que ainda contêm `nps` são lidas como `npsMean`, sem regravar a linha; o PUT não aceita mais `nps`. `sectorIds` contém até 200 setores ativos no momento da configuração. Para publicar um indicador é obrigatório escolher ao menos um setor. Ambas as listas exigem itens únicos. `periodDays` aceita inteiros de 1 a 90 e `refreshSeconds` de 30 a 3600. Uma lista vazia de indicadores desliga a exibição.

Cada indicador publicado inclui `status`: `available` quando há valor ou zero calculável, e `no_data` sem sessões ou respostas elegíveis. `privacy_suppressed` permanece no contrato para compatibilidade, mas não é emitido por limiar de amostra na TV Wall. Indicadores desabilitados são omitidos da lista. O SSE transmite a mesma estrutura do GET e verifica a passagem do tempo a cada 30 segundos com assinantes ativos; valores iguais não são reenviados.

Para `completionRate`, `value` é percentual inteiro ou `null`; para `npsMean`, é nota de 0 a 10 com uma casa decimal ou `null`; para `npsGroups`, é `{promoters,passives,detractors}` em porcentagens inteiras ou `null`. `totalEvaluations` é inteiro não negativo e `evaluationTrend` é lista de `{date: "AAAA-MM-DD", count: inteiro não negativo}`. Mostre o estado indisponível quando o valor for nulo. Configure `refreshSeconds: 30` para sincronização HTTP de 30 segundos, inclusive com SSE conectado. O frontend administrativo pode obter o token CSRF com `GET /api/auth/csrf`. O navegador público só precisa da rota de exibição e do SSE.

No frontend consultado em `FHDOD-front/src/features/tv-wall/TvWall.tsx`, o SSE já recebe `indicators` e fecha a conexão ao desmontar. O GET periódico é desativado enquanto `live` existe; para cumprir a sincronização de 30 segundos, mantenha o GET ativo e faça a exibição usar a resposta HTTP mais recente quando ela chegar. Atualize os identificadores e componentes para `npsMean`, `totalEvaluations` e `evaluationTrend`, inclua a série em gráfico e substitua os textos “dias completos” para refletir a janela móvel. Essas alterações de frontend não fazem parte desta entrega de backend.

As rotas administrativas retornam os erros de autenticação e autorização descritos acima. O PUT também retorna 403 `CSRF_INVALID`, 400 `TV_WALL_SECTOR_INVALID` para setor inexistente ou inativo e 400 `VALIDATION_ERROR` para campos inválidos. Query inválida na rota pública retorna 400 `VALIDATION_ERROR`.
