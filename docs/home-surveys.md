# Avaliações domiciliares de 48 horas

A funcionalidade usa campanhas e respostas próprias. Ela não grava em `submission_sessions`, não altera Analytics, TV Wall nem relatórios presenciais. A migration incremental `0021_home_surveys_48h.sql` cria seis tabelas, índices, políticas de acesso da conta da API e vínculos às versões publicadas de formulários.

`0022_home_surveys_integrity.sql` acrescenta vínculos compostos por campanha entre convite, resposta e pergunta, e fixa a versão da pergunta à versão associada ao setor da campanha. Respostas existentes recebem `campaign_id` a partir do convite; dados inconsistentes fazem a migration falhar, sem exclusão automática.

## Fluxo

1. Um superusuário ou gestor de todos os setores da campanha cria a campanha com setores e perguntas escolhidas dos formulários publicados. O texto, a posição e a versão de cada pergunta são preservados na campanha. Cada setor precisa conter uma pergunta NPS e uma pergunta padrão.
2. A administração gera links individuais. Neste estado eles são **gerados, não enviados** e não podem ser respondidos. Copiar o link também não registra envio.
3. Após enviar um link por um canal externo, a administração usa `POST /api/home-surveys/invites/:inviteId/send`. Esse ato registra `sent_at` e `expires_at = sent_at + 48 hours` de forma atômica. Não há integração automática de entrega.
4. O paciente abre `/avaliacao-domiciliar/:token` sem login. O backend valida o token e o prazo em cada acesso e envio. A resposta completa é gravada em uma transação com bloqueio da linha do convite; somente uma tentativa concorrente vence.

O token tem 32 bytes aleatórios codificados em base64url. A busca pública usa SHA-256; a versão recuperável para a administração fica cifrada com AES-256-GCM, usando chave derivada de `JWT_SECRET`. Trocar esse segredo impede recuperar os links já gerados. O token não entra nos logs de requisição nem nos diagnósticos de performance.

## Contrato

Rotas administrativas exigem cookie, papel `superuser` ou `sector_manager`, escopo de **todos** os setores da campanha e CSRF nas escritas:

- `GET/POST /api/home-surveys/campaigns`
- `GET /api/home-surveys/campaigns/:campaignId`
- `GET/POST /api/home-surveys/campaigns/:campaignId/invites`
- `POST /api/home-surveys/invites/:inviteId/send`
- `POST /api/home-surveys/invites/:inviteId/revoke`
- `GET /api/home-surveys/campaigns/:campaignId/statistics?sectorId=...`

Rotas públicas, sujeitas ao limite de requisições por IP:

- `GET /api/public/home-surveys/:token`
- `POST /api/public/home-surveys/:token/responses`

As respostas seguem o envelope `{ data: ... }`. Erros distinguem link inválido (`404`), ainda não enviado (`403`), expirado ou revogado (`410`) e já respondido (`409`). Os endpoints completos constam no OpenAPI.

As contagens de links são da campanha inteira; o filtro por setor afeta resultados, distribuições e evolução das respostas. `responseRate = responded / sent * 100`, ou `null` quando não há envios. As médias usam apenas respostas efetivas; o índice NPS é a porcentagem de promotores menos a de detratores. Os dados domiciliares não têm limiar de privacidade na interface administrativa, que já exige autorização por setor.
