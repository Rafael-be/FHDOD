# Auditoria de estabilização da TV Wall — 2026-11-29

## Contrato e acesso

`origin/develop` já contém a configuração JSONB persistente, a rota pública, o escopo de setores e a limitação de requisições. Os commits recuperados preservam a validação dos agregados antes da resposta pública. A configuração exige superusuário e CSRF; gestores acessam Analytics apenas nos setores autorizados. A rota pública não aceita filtros do cliente, não usa cookie e devolve somente os indicadores configurados. `indicators: []` interrompe a publicação de métricas. Não existe rota separada de visualização autenticada da TV Wall: o dashboard e o heatmap autenticados fornecem os agregados detalhados. `/api/sectors` fornece metadados de setores, sem indicadores.

## Consistência medida

Em PostgreSQL 17 descartável, a fixture `tv-wall-consistency.integration.test.ts` inseriu 20 sessões de um setor no mesmo dia de `America/Sao_Paulo`: 10 concluídas e 10 incompletas, todas com respostas. Dashboard e heatmap retornaram 20 iniciadas, 10 concluídas e taxa de 50%; a TV Wall retornou 50%. A média de satisfação foi 3, com dez notas 1 e dez notas 5. A média da nota NPS foi 5; o índice NPS tradicional foi 0, com dez detratores e dez promotores. O endpoint público expôs somente a taxa, o índice e as proporções configuradas. As regras de supressão da TV Wall tornam seus valores `null` em amostras pequenas, mesmo quando Analytics autenticado mostra os agregados completos.

As dez sessões concluídas estavam ligadas a uma faixa histórica `Dia`; as dez incompletas atravessavam a meia-noite local em `Madrugada`. Os filtros por nome e por ID retornaram os conjuntos corretos, sem multiplicar sessões. A consulta por gestor rejeitou setor fora do vínculo. Após novas respostas e mudança de estado, Analytics refletiu imediatamente os novos valores e a TV Wall os refletiu depois da expiração do cache de 30 segundos. Sessões com respostas, mas ainda incompletas, não entraram no numerador de conclusão. Um setor sem sessões retornou contagens zero no heatmap e indicadores `null` na TV Wall.

## Cache e pendências

O cache de indicadores é local a cada processo, com validade de 30 segundos. A configuração persistente é relida a cada requisição, portanto sua alteração invalida a chave efetiva inclusive entre instâncias. Novas respostas podem aparecer em momentos diferentes durante esses 30 segundos entre réplicas. Falha de consulta propaga erro e limpa o cache; não é convertida em satisfação zero. Redis não armazena os indicadores da TV Wall e seu uso para rate limiting não foi alterado.

`dashboard_dirty_groups` recebe registros durante submissões, mas não há consumidor no código atual. Dashboard e TV Wall consultam diretamente as tabelas operacionais, então essa fila não determina a atualização dos indicadores. O crescimento da tabela deve ser medido antes de definir uma rotina de limpeza ou agregação. Não foram consultados dados reais de produção nem verificada a configuração do frontend; divergências visuais permanecem fora desta auditoria.
