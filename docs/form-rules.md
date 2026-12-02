# Regras de formulários

## Rascunhos e publicação

Cada setor possui no máximo um rascunho persistido, identificado por `revision` e `base_form_version_id`. Salvar o rascunho não altera o ponteiro vigente. A publicação valida a revisão, exige exatamente um NPS e pelo menos uma pergunta padrão, grava um snapshot imutável e só retorna depois do commit.

Conflitos de revisão retornam `DRAFT_CONFLICT`. Snapshots são consultados por `GET /api/sectors/:sectorId/form-versions` e `GET /api/sectors/:sectorId/form-versions/:versionId`. A restauração copia o snapshot para o rascunho; ela não altera imediatamente o formulário vigente.

## Perguntas aplicáveis

`GET /api/questions?sectorId=:id` retorna `sectorState`:

- `current`: presente no formulário vigente;
- `draft`: presente somente na composição pendente;
- `applicable`: disponível para o setor, mas não incluída.

Associações encerradas permanecem no catálogo com `active: false`, permitindo preservar remoções intencionais sem excluir a pergunta. A reinclusão ocorre somente por alteração explícita do rascunho.

Uma nova pergunta padrão publicada para setores selecionados ou globais é adicionada aos snapshots vigentes válidos na mesma transação. Setores sem formulário vigente não recebem uma publicação inválida.

## NPS

O formulário publicado deve conter exatamente um NPS. A criação de NPS não substitui automaticamente um NPS vigente. A troca ocorre no rascunho e só passa a valer após publicação. NPS global é resolvido dinamicamente para setores sem override específico.

## Favoritas

As versões favoritas são persistidas em `submission_form_version_favorites`, com limite de três por setor. As operações usam advisory lock, são idempotentes e não criam publicação:

- `PUT /api/sectors/:sectorId/form-versions/:versionId/favorite`
- `DELETE /api/sectors/:sectorId/form-versions/:versionId/favorite`

O histórico lista favoritas primeiro, da mais recente para a mais antiga, seguido das demais versões na mesma ordem, com o ID como desempate.

## Concorrência

Publicações e mutações de catálogo usam transações PostgreSQL e locks por setor. Falhas transitórias `40P01` e `40001` podem ser repetidas até três vezes; erros de validação e conflitos de domínio não sofrem retry.
