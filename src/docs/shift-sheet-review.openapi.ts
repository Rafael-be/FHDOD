const security = [{ cookieAuth: [] }];
const csrf = { name: "x-csrf-token", in: "header", required: true, schema: { type: "string" } };
const binaryCsv = { required: true, content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } };

export const csvShiftReviewSchemas = {
  CsvShiftIssue: { type: "object", required: ["reason"], properties: {
    line: { type: "integer", nullable: true }, field: { type: "string", nullable: true }, sectorCode: { type: "string", nullable: true },
    dayOfWeek: { type: "integer", nullable: true }, rangeIndex: { type: "integer", nullable: true }, reason: { type: "string" },
  } },
  CsvShiftRange: { type: "object", required: ["sectorCode", "dayOfWeek", "name", "startsAt", "endsAt"], properties: {
    sectorCode: { type: "string" }, dayOfWeek: { type: "integer", minimum: 1, maximum: 7 }, name: { type: "string" },
    startsAt: { type: "string", example: "08:00" }, endsAt: { type: "string", example: "16:00" },
  } },
  CsvShiftReviewResult: { type: "object", required: ["valid", "baseVersionId", "contentSha256", "issues", "warnings", "affectedSectors", "changes", "reviewToken", "reviewExpiresAt"], properties: {
    valid: { type: "boolean" }, baseVersionId: { type: "integer", nullable: true, description: "ID global, não o número sequencial." },
    contentSha256: { type: "string", description: "SHA-256 hexadecimal dos bytes exatos enviados, inclusive BOM." },
    issues: { type: "array", items: { $ref: "#/components/schemas/CsvShiftIssue" } },
    warnings: { type: "array", items: { $ref: "#/components/schemas/CsvShiftIssue" } },
    affectedSectors: { type: "array", items: { type: "string" }, description: "Códigos de setores com mudanças; na versão legada ou CSV inválido, todos os códigos das linhas legíveis." },
    changes: { type: "object", nullable: true, description: "null se CSV inválido ou versão vigente legada. Mudança de nome aparece como remoção + adição.", properties: {
      added: { type: "array", items: { $ref: "#/components/schemas/CsvShiftRange" } },
      removed: { type: "array", items: { $ref: "#/components/schemas/CsvShiftRange" } },
      changed: { type: "array", items: { type: "object", properties: { before: { $ref: "#/components/schemas/CsvShiftRange" }, after: { $ref: "#/components/schemas/CsvShiftRange" } } } },
      closedDays: { type: "array", items: { type: "object", properties: { sectorCode: { type: "string" }, dayOfWeek: { type: "integer" } } } },
      openedDays: { type: "array", items: { type: "object", properties: { sectorCode: { type: "string" }, dayOfWeek: { type: "integer" } } } },
    } },
    reviewToken: { type: "string", nullable: true, description: "Comprovante assinado; null quando valid=false." },
    reviewExpiresAt: { type: "string", format: "date-time", nullable: true, description: "15 minutos após a pré-validação." },
  } },
};

export const csvShiftReviewPaths = {
  "/api/shift-sheets/validate": { post: {
    summary: "Pré-valida CSV e calcula impacto sem publicar",
    description: "Somente superusuário. Envie os mesmos bytes que serão confirmados. Retorna 200 também para CSV inválido (valid=false); não cria versão nem tentativa de upload. Um arquivo antigo com versão vigente igual ainda mostra adições, remoções e alterações. Com versão legada, changes=null e há aviso explícito.",
    security, parameters: [csrf], requestBody: binaryCsv,
    responses: { "200": { description: "data: CsvShiftReviewResult", content: { "application/json": { schema: { type: "object", properties: { data: { $ref: "#/components/schemas/CsvShiftReviewResult" } } } } } },
      "400": { description: "INVALID_SHIFT_SHEET_BODY" }, "403": { description: "Sem permissão ou CSRF inválido" }, "413": { description: "Arquivo acima de 5 MB" } },
  } },
};

export const csvShiftUploadPost = {
  summary: "Confirma CSV previamente revisado e publica nova versão global",
  description: "Mudança incompatível com uploads antigos: a pré-validação POST /api/shift-sheets/validate é obrigatória. Use o mesmo arquivo binário, o mesmo usuário e o ID de base devolvido. O comprovante expira em 15 minutos; não é reutilizável após mudança de versão. O upload revalida dentro do bloqueio exclusivo e preenche uploaded_by_user_id. CSV UTF-8 com BOM, separador ; e colunas codigo_setor;nome_setor;nome_turno;hora_inicio;hora_fim;dia_semana_iso. Cada setor ativo deve declarar sete dias. FECHADO usa 00:00;00:00. Faixas parciais são permitidas.",
  security,
  parameters: [csrf,
    { name: "X-Expected-Shift-Version", in: "header", required: true, schema: { type: "integer", minimum: 0 }, description: "baseVersionId da pré-validação; 0 quando baseVersionId=null." },
    { name: "X-Shift-Sheet-Review-Token", in: "header", required: true, schema: { type: "string" }, description: "reviewToken da pré-validação, vinculado ao SHA-256, usuário, versão e prazo." }],
  requestBody: binaryCsv,
  responses: { "201": { description: "data: {versionId, warnings}; nova versão publicada" },
    "400": { description: "INVALID_SHIFT_SHEET ou INVALID_SHIFT_SHEET_BODY" },
    "403": { description: "Sem permissão ou CSRF inválido" },
    "409": { description: "SHIFT_REVIEW_INVALID (arquivo, usuário, versão ou prazo divergente), SHIFT_VERSION_CONFLICT com currentVersionId/currentVersionNumber em error.details, ou SHIFT_SHEET_INCOMPLETE após alteração concorrente da lista de setores" },
    "413": { description: "Arquivo acima de 5 MB" },
    "428": { description: "SHIFT_PRECONDITION_REQUIRED ou SHIFT_REVIEW_REQUIRED" } },
};
