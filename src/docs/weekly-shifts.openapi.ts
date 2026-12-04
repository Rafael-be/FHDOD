const secured = [{ cookieAuth: [] }];
const sectorId = { name: "id", in: "path", required: true, schema: { type: "integer", minimum: 1 } };
const versionId = { name: "versionId", in: "path", required: true, schema: { type: "integer", minimum: 1 } };
const csrf = { name: "x-csrf-token", in: "header", required: true, schema: { type: "string" } };

export const weeklyShiftSchemas = {
  WeeklyShiftInput: { type: "object", required: ["days"], properties: { days: { type: "array", description: "Os sete dias ISO devem estar presentes. FECHADO exige ranges vazio; dia aberto exige ao menos uma faixa.", items: { type: "object", required: ["dayOfWeek", "isClosed", "ranges"], properties: {
    dayOfWeek: { type: "integer", minimum: 1, maximum: 7 }, isClosed: { type: "boolean" },
    ranges: { type: "array", items: { type: "object", required: ["name", "startsAt", "endsAt"], properties: {
      name: { type: "string" }, startsAt: { type: "string", pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" }, endsAt: { type: "string", pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" },
    } } },
  } } } } },
};

export const weeklyShiftPaths = {
  "/api/shift-sheets/current/metadata": { get: { summary: "Consulta os metadados da versão global vigente", description: "Somente superusuário. data=null quando ainda não existe versão publicada.", security: secured, responses: { "200": { description: "data: {id, versionNumber, isCurrent, publishedAt, csvFormat, publisherUserId, source} ou null" }, "403": { description: "Sem permissão" } } } },
  "/api/sectors/{id}/shifts": { get: { summary: "Consulta a semana vigente do setor", description: "status=unconfigured, legacy, incomplete ou published. isClosed=null significa dia sem configuração; uncovered indica intervalos sem turno e usa 24:00 apenas como limite visual.", security: secured, parameters: [sectorId], responses: { "200": { description: "data: {sector, version, status, days[7], legacyRanges}; cada dia inclui dayOfWeek, isClosed, ranges e uncovered" }, "404": { description: "Setor não encontrado" } } } },
  "/api/sectors/{id}/shifts/versions": { get: { summary: "Lista versões globais para consulta do histórico do setor", description: "Inclui versões globais anteriores à criação do setor, que aparecerão como unconfigured no detalhe. Ordenação decrescente por versionNumber.", security: secured, parameters: [sectorId, { name: "page", in: "query", schema: { type: "integer", minimum: 1, default: 1 } }, { name: "pageSize", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 20 } }], responses: { "200": { description: "data: {items, total, page, pageSize}" }, "404": { description: "Setor não encontrado" } } } },
  "/api/sectors/{id}/shifts/versions/{versionId}": { get: { summary: "Consulta a configuração histórica sem modificá-la", security: secured, parameters: [sectorId, versionId], responses: { "200": { description: "Mesmo contrato da semana vigente, mais changesFromPrevious; null quando não houver versão anterior ou quando o formato legado impedir comparação segura" }, "404": { description: "Setor ou versão não encontrado" } } } },
  "/api/sectors/{id}/shifts/validate": { post: { summary: "Pré-valida um rascunho semanal sem publicar", description: "Retorna 200 também para rascunhos inválidos: data.valid=false, issues com dayOfWeek/rangeIndex/field/reason, changes=null. Quando válido, changes contém added, removed, changed, closedDays e openedDays; baseVersionId identifica a versão revisada.", security: secured, parameters: [sectorId, csrf], requestBody: { required: true, content: { "application/json": { schema: { $ref: "#/components/schemas/WeeklyShiftInput" } } } }, responses: { "200": { description: "data: {valid, baseVersionId, issues, changes}" }, "400": { description: "Corpo malformado" }, "403": { description: "Sem permissão ou CSRF inválido" }, "404": { description: "Setor não encontrado" }, "409": { description: "Setor inativo ou versão vigente legada" } } } },
};
