export type ProcessingIssue = {
  id?: string;
  code: string;
  severity: string;
  recoverable?: boolean;
  affectedFieldPath: string | null;
  message?: string;
  createdAt?: string | null;
};

export type ProcessingRun = {
  id: string;
  processingVersion: number;
  status: string;
  triggerKind: string;
  parserVersion: string;
  resultSchemaVersion: string | null;
  pipelineFingerprint: string | null;
  promotionOutcome: string;
  comparisonSummary?: Record<string, unknown>;
  promotedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  active: boolean;
  decisionRequired: boolean;
};

export type ProcessingComparisonPreview = {
  baseRunId: string;
  candidateRunId: string;
  fields: Array<{
    fieldPath: string;
    before: string | null;
    after: string | null;
    change: 'UNCHANGED' | 'ADDED' | 'REMOVED' | 'CHANGED';
  }>;
  lineItems: {
    beforeCount: number;
    afterCount: number;
    changed: boolean;
    changes?: Array<{
      itemOrdinal: number;
      before: ProcessingComparisonLineItem | null;
      after: ProcessingComparisonLineItem | null;
    }>;
  };
};

export type ProcessingComparisonLineItem = {
  itemOrdinal: number;
  rawDescription: string;
  normalizedConceptCode: string | null;
  amount: string;
  currencyCode: string;
  itemType: string;
  isRecurring: boolean | null;
  sourceField?: string | null;
};

export function remunerationColumnLabel(sourceField?: string | null) {
  if (sourceField === 'settlement.remunerativeAmount') return 'Columna remunerativa';
  if (sourceField === 'settlement.nonRemunerativeAmount') return 'Columna no remunerativa';
  return 'Columna sin determinar';
}

export function isConformedMinimum(item: { normalizedConceptCode: string | null; rawDescription: string }) {
  return item.normalizedConceptCode === 'BASIC_SALARY' && /\bsueldo\s+m[ií]nimo\s+conformado\b/i.test(item.rawDescription);
}

export type ProcessingRunDetail = ProcessingRun & {
  issues: ProcessingIssue[];
  comparisonPreview: ProcessingComparisonPreview | null;
  compatiblePromotionCount: number;
};

export type DocumentAnalysis = {
  status: string;
  activeRunId: string | null;
  currentRun: ProcessingRun | null;
  issues: ProcessingIssue[];
  reprocess: { available: boolean; retryAvailable?: boolean; inProgress: boolean; latestOutcome: string | null };
};

export type ReprocessingCandidate = {
  documentId: string;
  activeRunId: string;
  activeProcessingVersion: number;
  parserVersion: string;
  pipelineFingerprint: string | null;
  inProgress: boolean;
  available: boolean;
  message: string;
  issues: ProcessingIssue[];
};

export type ReprocessingBatch = {
  id: string;
  status: string;
  triggerKind: string;
  createdAt: string | null;
  updatedAt: string | null;
  completedAt: string | null;
  progress: {
    total: number;
    queued: number;
    processing: number;
    improved: number;
    unchanged: number;
    reviewRequired: number;
    failed: number;
    skipped: number;
  };
};

// La señal del campo y el control de completitud se conservan por separado en la corrida.
// En el detalle representan una sola observación sobre el básico vigente.
export function analysisForReview(
  analysis: DocumentAnalysis,
  settlement: { settlementType: string; basicAmount?: string | null } | null,
  lineItems: ReadonlyArray<{ normalizedConceptCode: string | null; rawDescription: string }>,
): DocumentAnalysis {
  const basicIssues = analysis.issues.filter((issue) =>
    issue.severity === 'WARNING' && issue.affectedFieldPath === 'settlement.basicAmount'
    && ['BASIC_AMOUNT_MISSING', 'LABEL_OR_LAYOUT_NOT_RECOGNIZED', 'VALUE_NOT_INTERPRETABLE'].includes(issue.code));
  if (!basicIssues.length) return analysis;

  const unreadable = basicIssues.find((issue) => issue.code === 'VALUE_NOT_INTERPRETABLE');
  const selected = unreadable ?? basicIssues[0];
  const issues = analysis.issues.filter((issue) => !basicIssues.includes(issue));
  if (!settlement?.basicAmount && (!settlement || settlement.settlementType === 'NORMAL' || unreadable)) {
    const minimum = !unreadable && lineItems.some(isConformedMinimum);
    const reason = unreadable
      ? 'Detectamos el campo de sueldo básico, pero no pudimos leer su importe.'
      : minimum
        ? 'El recibo informa un sueldo mínimo conformado. El básico contractual queda en blanco.'
        : 'No identificamos el sueldo básico.';
    issues.push({
      ...selected,
      severity: minimum ? 'INFO' : selected.severity,
      recoverable: basicIssues.some((issue) => issue.recoverable),
      message: `${reason} Completá el sueldo básico en «Campos detectados» sólo si figura por separado en el recibo.`,
    });
  }
  return {
    ...analysis,
    status: analysis.status === 'COMPLETED_WITH_WARNINGS' && !issues.length ? 'COMPLETED' : analysis.status,
    issues,
  };
}

export function analysisPresentation(analysis: DocumentAnalysis) {
  if (analysis.reprocess.inProgress || ['RUNNING', 'PROCESSING'].includes(analysis.status)) {
    if (!analysis.activeRunId) {
      return { tone: 'pending', title: 'Analizando el documento', body: 'Te avisaremos acá cuando termine la lectura.' };
    }
    return { tone: 'pending', title: 'Buscando una mejora', body: 'La versión activa sigue disponible mientras analizamos y comparamos el nuevo resultado.' };
  }
  if (analysis.issues.some((issue) => issue.code.startsWith('COUNTRY_') && issue.severity !== 'INFO')) {
    return { tone: 'warning', title: 'Jurisdicción para revisar', body: 'Revisá el país del empleo y la asociación del documento antes de volver a analizarlo.' };
  }
  if (analysis.status === 'FAILED' || analysis.reprocess.latestOutcome === 'FAILED') {
    if (!analysis.activeRunId) {
      return { tone: 'danger', title: 'No se pudo analizar el documento', body: 'La lectura terminó sin generar datos salariales.' };
    }
    return { tone: 'danger', title: 'La mejora no pudo completarse', body: 'Conservamos intacta la versión que ya estaba activa.' };
  }
  if (analysis.status === 'CANCELLED' || analysis.reprocess.latestOutcome === 'CANCELLED') {
    return { tone: 'warning', title: 'Análisis cancelado', body: analysis.activeRunId ? 'La versión activa se conservó sin cambios.' : 'El intento quedó cancelado y se puede reintentar cuando esté disponible.' };
  }
  if (analysis.reprocess.latestOutcome === 'REJECTED_REGRESSION') {
    return { tone: 'warning', title: 'Se conservó el mejor resultado', body: 'La versión nueva era menos completa o fue descartada y no reemplazó al análisis activo.' };
  }
  if (analysis.reprocess.available) {
    return { tone: 'improvement', title: 'Hay una mejora disponible', body: 'Una versión nueva puede volver a buscar los datos que faltan.' };
  }
  if (analysis.reprocess.latestOutcome === 'PROMOTED') {
    return analysis.status === 'REVIEW_REQUIRED'
      ? { tone: 'warning', title: 'Mejora aplicada, revisión pendiente', body: 'El resultado nuevo quedó activo, pero necesita revisión antes de volver a incluirlo en las estadísticas.' }
      : { tone: 'ready', title: 'Mejora aplicada', body: 'La comparación confirmó un resultado mejor y quedó activo.' };
  }
  if (analysis.activeRunId && analysis.currentRun?.decisionRequired) {
    return { tone: 'warning', title: 'Nueva lectura para confirmar', body: 'Compará el cambio y elegí cuál conservar.' };
  }
  if (analysis.status === 'REVIEW_REQUIRED' || analysis.reprocess.latestOutcome === 'REVIEW_REQUIRED') {
    if (analysis.activeRunId && analysis.currentRun && !analysis.currentRun.active) {
      return { tone: 'ready', title: 'Lectura anterior conservada', body: 'Esta versión no tiene cambios pendientes de confirmación.' };
    }
    return { tone: 'warning', title: 'Revisá los datos del recibo', body: 'Verificá los datos detectados y completá la información que falte.' };
  }
  if (analysis.reprocess.latestOutcome === 'UNCHANGED') {
    return { tone: 'ready', title: 'Análisis actualizado', body: 'La versión nueva no cambió los datos útiles; conservamos el resultado activo.' };
  }
  const onlyIssue = analysis.issues.length === 1 ? analysis.issues[0] : null;
  if (onlyIssue?.severity === 'INFO' && onlyIssue.affectedFieldPath === 'settlement.basicAmount'
    && ['COMPLETED', 'COMPLETED_WITH_WARNINGS'].includes(analysis.status)) {
    return { tone: 'ready', title: 'Recibo analizado', body: '' };
  }
  if (analysis.status === 'COMPLETED_WITH_WARNINGS' || analysis.issues.length) {
    return { tone: 'warning', title: 'Análisis con observaciones', body: 'El recibo se puede usar, pero algunos datos no pudieron identificarse.' };
  }
  if (analysis.status === 'UNAVAILABLE') {
    return { tone: 'danger', title: 'Análisis no disponible', body: 'Todavía no hay un resultado estructurado para este documento.' };
  }
  return { tone: 'ready', title: 'Análisis completo', body: 'Este es el resultado activo del documento.' };
}

export function issueLabel(issue: Pick<ProcessingIssue, 'affectedFieldPath' | 'message'> & { code?: string }) {
  const countryMessage = ({
    COUNTRY_UNCONFIRMED: 'Confirmá el país del empleo y asociá este documento.',
    COUNTRY_EMPLOYMENT_CONFLICT: 'El país detectado difiere del empleo; revisá la asociación.',
    COUNTRY_SNAPSHOT_CONFLICT: 'El país detectado difiere del país histórico del documento; revisá la asociación.',
    COUNTRY_NOT_SUPPORTED: 'Todavía no hay un analizador salarial compatible con el país de este documento.',
  } as Record<string, string>)[issue.code ?? ''];
  if (countryMessage) return countryMessage;
  if (issue.message) return issue.message;
  if (issue.affectedFieldPath === 'settlement.basicAmount') return 'No pudimos identificar el sueldo básico de este recibo.';
  return 'Hay un dato del recibo que no pudimos identificar.';
}

export function batchIsActive(batch: ReprocessingBatch | null) {
  return batch !== null && ['PENDING', 'RUNNING'].includes(batch.status);
}

export function batchResolved(batch: ReprocessingBatch) {
  const { improved, unchanged, reviewRequired, failed, skipped } = batch.progress;
  return improved + unchanged + reviewRequired + failed + skipped;
}

export function batchWasDismissed(batch: ReprocessingBatch | null, dismissedBatchId: string | null) {
  return batch !== null && !batchIsActive(batch) && batch.id === dismissedBatchId;
}

export function shouldHydrateActiveBatch(errorCode: string) {
  return errorCode === 'REPROCESSING_BATCH_ALREADY_ACTIVE';
}

export function processingHealthPage(value: string | null) {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 && page <= 1_000 ? page : 1;
}

export function processingHealthPagination(
  versions: { page: number; pageSize: number; total: number },
  issues: { page: number; pageSize: number; total: number },
) {
  const page = versions.page;
  const pages = Math.max(
    1,
    Math.ceil(versions.total / Math.max(1, versions.pageSize)),
    Math.ceil(issues.total / Math.max(1, issues.pageSize)),
  );
  return { page, pages, hasPrevious: page > 1, hasNext: page < pages };
}

export function runNeedsDecision(run: Pick<ProcessingRun, 'decisionRequired'>) {
  return run.decisionRequired;
}

export function compatiblePromotionLabel(count: number) {
  return count > 1 ? `Confirmar el cambio en ${count} recibos` : null;
}

export function processingRunDecisionPayload(
  decision: 'PROMOTE' | 'KEEP_ACTIVE',
  scope: 'DOCUMENT' | 'COMPATIBLE',
  expectedActiveRunId: string | null,
  compatiblePromotionCount: number,
) {
  return scope === 'COMPATIBLE'
    ? { decision, scope, expectedActiveRunId, expectedCompatiblePromotionCount: compatiblePromotionCount }
    : { decision, expectedActiveRunId };
}

export function runOutcomeLabel(outcome: string) {
  return ({
    NOT_EVALUATED: 'Sin comparación',
    PROMOTED: 'Mejora aplicada',
    UNCHANGED: 'Sin cambios útiles',
    REVIEW_REQUIRED: 'Requiere revisión',
    REJECTED_REGRESSION: 'Se conservó la versión anterior',
  } as Record<string, string>)[outcome] ?? outcome.replaceAll('_', ' ').toLowerCase();
}

export function triggerLabel(trigger: string) {
  return ({
    LEGACY_UNKNOWN: 'Análisis anterior',
    INITIAL_UPLOAD: 'Carga inicial',
    USER_TYPE_CONFIRMATION: 'Confirmación del tipo de documento',
    USER_REPROCESS: 'Solicitado por vos',
    ADMIN_REPROCESS: 'Recuperación operativa',
    PARSER_UPGRADE: 'Actualización del analizador',
    AUTOMATIC_RECOVERY: 'Recuperación automática',
  } as Record<string, string>)[trigger] ?? trigger.replaceAll('_', ' ').toLowerCase();
}
