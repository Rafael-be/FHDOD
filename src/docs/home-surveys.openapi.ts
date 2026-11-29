const cookie = [{ cookieAuth: [] }];
const uuid = { type: "string", format: "uuid" };
const campaign = [{ name: "campaignId", in: "path", required: true, schema: uuid }];
const invite = [{ name: "inviteId", in: "path", required: true, schema: uuid }];
const token = [{ name: "token", in: "path", required: true, schema: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" } }];
const csrf = [{ name: "x-csrf-token", in: "header", required: true, schema: { type: "string" } }];
const json = (schema: object) => ({ required: true, content: { "application/json": { schema } } });
export const homeSurveyPaths = {
  "/api/home-surveys/campaigns": {
    get: { summary: "Lista campanhas totalmente autorizadas ao gestor", security: cookie, responses: { "200": { description: "Campanhas com setores e data de criação" } } },
    post: { summary: "Cria campanha com snapshot dos formulários publicados", security: cookie, parameters: csrf,
      requestBody: json({ type: "object", required: ["name", "sectorIds"], properties: { name: { type: "string", maxLength: 160 }, sectorIds: { type: "array", items: { type: "integer" } }, questions: { type: "array", items: { type: "object", required: ["sectorId", "questionId", "questionVersionId"] } } } }),
      responses: { "201": { description: "Campanha criada" }, "403": { description: "Setor fora do escopo" }, "409": { description: "Setor sem formulário vigente" } } },
  },
  "/api/home-surveys/campaigns/{campaignId}": { get: { summary: "Consulta campanha e perguntas versionadas", security: cookie, parameters: campaign, responses: { "200": { description: "Campanha e snapshots por setor" } } } },
  "/api/home-surveys/campaigns/{campaignId}/invites": {
    get: { summary: "Consulta convites e links individuais protegidos", security: cookie, parameters: campaign, responses: { "200": { description: "Estados gerado, enviado, respondido, expirado ou revogado" } } },
    post: { summary: "Gera até 100 convites sem registrá-los como enviados", security: cookie, parameters: [...campaign, ...csrf], requestBody: json({ type: "object", required: ["count"], properties: { count: { type: "integer", minimum: 1, maximum: 100 } } }), responses: { "201": { description: "Convites gerados" } } },
  },
  "/api/home-surveys/invites/{inviteId}/send": { post: { summary: "Registra envio manual e inicia validade de 48 horas", security: cookie, parameters: [...invite, ...csrf], requestBody: json({ type: "object" }), responses: { "200": { description: "Convite enviado, com sentAt e expiresAt" }, "409": { description: "Estado inválido" } } } },
  "/api/home-surveys/invites/{inviteId}/revoke": { post: { summary: "Revoga convite ainda não respondido", security: cookie, parameters: [...invite, ...csrf], requestBody: json({ type: "object" }), responses: { "200": { description: "Convite revogado" }, "409": { description: "Já respondido" } } } },
  "/api/home-surveys/campaigns/{campaignId}/statistics": { get: { summary: "Estatísticas independentes das pesquisas presenciais", security: cookie, parameters: [...campaign, { name: "sectorId", in: "query", schema: { type: "integer" } }], responses: { "200": { description: "Contagens, taxa de resposta, resultados por setor, NPS, distribuição e evolução" } } } },
  "/api/public/home-surveys/{token}": { get: { summary: "Consulta formulário domiciliar por link individual válido", parameters: token, responses: { "200": { description: "Nome da campanha, prazo e perguntas versionadas" }, "403": { description: "Convite ainda não marcado como enviado" }, "404": { description: "Link inválido" }, "410": { description: "Link expirado ou revogado" } } } },
  "/api/public/home-surveys/{token}/responses": { post: { summary: "Conclui avaliação domiciliar atomicamente", parameters: token, requestBody: json({ type: "object", required: ["answers"], properties: { answers: { type: "array", items: { type: "object", required: ["questionId", "status", "score"] } } } }), responses: { "201": { description: "Avaliação concluída" }, "400": { description: "Respostas incompletas ou inválidas" }, "409": { description: "Já respondida" }, "410": { description: "Convite expirado ou revogado" } } } },
};
