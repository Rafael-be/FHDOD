# Diagnóstico da TV Wall — 27/11/2026

## Contrato verificado

A rota pública `GET /api/public/tv-wall` retorna `{data:{periodDays,refreshSeconds,indicators:[{id,value}]}}`. Os IDs aceitos são `completionRate`, `nps` e `npsGroups`. `completionRate` é percentual inteiro de 0 a 100 ou `null`; `nps` é o **índice NPS** de −100 a +100 ou `null`; `npsGroups` contém `promoters`, `passives`, `detractors` em percentuais inteiros ou é `null`. O frontend em `src/features/tvDisplay.ts` consome exatamente essas chaves e faixas. Não há série temporal no contrato público da TV Wall.

O backend calcula o período pelos **últimos N dias completos em America/Sao_Paulo**, encerrando à meia-noite de hoje. Uma pesquisa iniciada hoje não entra no painel até o próximo dia. O frontend exibe expressamente “Últimos N dias completos”. O índice NPS da TV Wall usa `100 × (promotores − detratores) / respostas NPS`; a nota média NPS de 0 a 10 mostrada em Analytics é outra medida. As diferenças de período, escopo e supressão impedem uma comparação direta com o dashboard sem alinhar os filtros.

A configuração persistida padrão tem `indicators: []`, portanto uma instalação ainda não configurada retorna lista vazia e o frontend mostra “Nenhum indicador publicado”. Valores `null` são esperados quando o limiar de privacidade não é atendido: a taxa de conclusão exige amostras mínimas de sessões iniciadas e dos grupos de completas/incompletas; o NPS exige ao menos 10 participantes em cada categoria NPS presente. O frontend mostra “Indisponível” para esses casos. A ausência de respostas não é convertida em zero.

## Evidência local

Os testes de integração `analytics.integration.test.ts` e `tv-wall.persistence.integration.test.ts` passaram no PostgreSQL local `fhdod_test`, depois de aplicar o bootstrap e as 21 migrations. Eles cobrem configuração, agregados NPS, taxa de conclusão, ausência de respostas, troca de configuração com cache aquecido e seleção de setores. `TvWall.test.tsx` confirma que o frontend consulta a rota pública sem cookies, recupera após falha de rede e rejeita campos inesperados. O filtro de datas usado pelo backend foi convertido pelo PostgreSQL para o fuso de São Paulo. Nenhum banco ou resposta da produção foi consultado; por isso não é possível atribuir o caso observado a uma configuração ou amostra de produção específica.

## Correção de backend

`TvWallService.display` agora valida todos os agregados antes de enviá-los. `NaN`, `Infinity`, números fora da escala, strings e campos ausentes produzem erro, sem construir um painel aparentemente válido. O cache desse resultado inválido é descartado para que a próxima consulta possa tentar novamente. O teste `tv-wall.service.test.ts` cobre valores válidos, nulos, cache e agregados malformados. O cache de métricas permanece em 30 segundos; a configuração ainda é lida a cada GET para refletir alterações feitas por outra instância.

## Pendência de interface

`src/features/TvWall.tsx` renderiza **cartões de indicadores**, sem componente de gráfico. Se o resultado esperado era um gráfico ou série temporal, a implementação dessa visualização pertence ao frontend e exigirá definir um contrato de série antes de mudar a API. Conforme o escopo desta etapa, a TV Wall do frontend não foi modificada.
