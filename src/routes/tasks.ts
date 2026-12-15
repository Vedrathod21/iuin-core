import { Express, Request, Response } from 'express';
import { z } from 'zod';
import { getAuditLog } from '../registry.js';
import { rbacGuard } from '../security.js';
import {
  runCollaborativeTask,
  submitCollaborativeTaskAsync,
  listTasksAsync,
  getTaskAsync,
  cancelTask,
  finalizeTaskOutcomeFromVerification,
} from '../orchestrator.js';
import { getKnowledgeStore } from '../knowledge.js';
import { generateReportDocx, generateReportPdf } from '../exporter.js';
import { putArtifact } from '../s3.js';
import { VerificationStatus } from '../types.js';
import { applyPaginationResponse } from '../pagination.js';
import { tenantIdOf } from './helpers.js';

const taskSchema = z.object({
  title: z.string().min(1).max(300),
  question: z.string().min(1).max(8000).optional(),
  description: z.string().min(1).max(8000).optional(),
  input: z.record(z.string(), z.any()).optional(),
  execution_policy: z
    .object({
      parallel: z.boolean().optional(),
      human_review: z.boolean().optional(),
      async: z.boolean().optional(),
      selection_strategy: z.enum(['balanced', 'quality', 'latency', 'cost']).optional(),
    })
    .optional(),
  context: z.string().max(5000).optional(),
  constraints: z.array(z.string().max(300)).max(25).optional(),
  professions: z.array(z.string().max(120)).max(20).optional(),
  target_domains: z.array(z.string().max(80)).max(20).optional(),
  target_departments: z.array(z.string().max(120)).max(10).optional(),
  additional_requirements: z.string().max(3000).optional(),
  available_resources: z.string().max(3000).optional(),
  execution_mode: z.enum(['gemini', 'mock', 'external']).optional(),
  selection_strategy: z.enum(['balanced', 'quality', 'latency', 'cost']).optional(),
  async: z.boolean().optional(),
  enable_uamie: z.boolean().optional(),
  output_format: z.string().max(80).optional(),
  use_agents: z.boolean().optional(),
  ingest_knowledge: z.boolean().optional(),
  use_domains: z.boolean().optional(),
  use_distributed: z.boolean().optional(),
  idempotency_key: z.string().max(128).optional(),
  enable_critique_loop: z.boolean().optional(),
  critique_max_rounds: z.number().int().min(1).max(5).optional(),
  critique_consensus_threshold: z.number().min(0.5).max(0.99).optional(),
});

export function registerTaskRoutes(app: Express): void {
  app.get('/v1/tasks', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const items = await listTasksAsync(tenantIdOf(req));
    res.json(applyPaginationResponse(res, req, items, 50, (t) => t.created_at, (t) => t.task_id));
  });

  app.get('/v1/tasks/:task_id', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const report = await getTaskAsync(req.params.task_id, tenantIdOf(req));
    if (!report) return res.status(404).json({ detail: 'Task not found' });
    res.json({ task_id: report.task_id, status: report.status, report });
  });

  app.post('/v1/tasks/:task_id/cancel', rbacGuard('operator'), (req: Request, res: Response) => {
    const updated = cancelTask(req.params.task_id, tenantIdOf(req));
    if (!updated) return res.status(404).json({ detail: 'Task not found' });
    res.json({ task_id: updated.task_id, status: updated.status, report: updated });
  });

  app.get('/v1/tasks/:task_id/results', rbacGuard('readonly'), async (req: Request, res: Response) => {
    const report = await getTaskAsync(req.params.task_id, tenantIdOf(req));
    if (!report) return res.status(404).json({ detail: 'Task not found' });
    res.json({
      task_id: report.task_id,
      status: report.status,
      human_review_status: report.human_review_status,
      final_outcome: report.final_outcome || null,
      model_results: report.model_results,
      domain_results: report.domain_results || [],
      comparison: report.comparison || null,
      verification_notes: report.verification_notes,
      reproducibility: report.reproducibility || null,
    });
  });

  app.get('/v1/tasks/:task_id/export/docx', rbacGuard('readonly'), async (req: Request, res: Response) => {
    try {
      const tenantId = tenantIdOf(req);
      const report = await getTaskAsync(req.params.task_id, tenantId);
      if (!report) return res.status(404).json({ detail: 'Task not found' });
      const buffer = await generateReportDocx(report);
      if (req.query.persist === 'true') {
        const artifact = await putArtifact({
          task_id: report.task_id,
          tenant_id: tenantId,
          kind: 'task_export_docx',
          filename: `IUIN-Report-${report.task_id}.docx`,
          content_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          data: buffer,
        });
        res.setHeader('X-Artifact-Id', artifact.artifact_id);
        res.setHeader('X-Artifact-Backend', artifact.storage_backend);
      }
      getAuditLog().record('tool-docgen-001', 'EXPORT_DOCX', report.task_id, `Generated DOCX deliverable (${buffer.length} bytes)`, 'public', tenantId);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="IUIN-Report-${report.task_id}.docx"`);
      res.send(buffer);
    } catch (err: any) {
      res.status(500).json({ detail: err.message || String(err) });
    }
  });

  app.get('/v1/tasks/:task_id/export/pdf', rbacGuard('readonly'), async (req: Request, res: Response) => {
    try {
      const tenantId = tenantIdOf(req);
      const report = await getTaskAsync(req.params.task_id, tenantId);
      if (!report) return res.status(404).json({ detail: 'Task not found' });
      const buffer = await generateReportPdf(report);
      if (req.query.persist === 'true') {
        const artifact = await putArtifact({
          task_id: report.task_id,
          tenant_id: tenantId,
          kind: 'task_export_pdf',
          filename: `IUIN-Report-${report.task_id}.pdf`,
          content_type: 'application/pdf',
          data: buffer,
        });
        res.setHeader('X-Artifact-Id', artifact.artifact_id);
        res.setHeader('X-Artifact-Backend', artifact.storage_backend);
      }
      getAuditLog().record('tool-docgen-001', 'EXPORT_PDF', report.task_id, `Generated PDF deliverable (${buffer.length} bytes)`, 'public', tenantId);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="IUIN-Report-${report.task_id}.pdf"`);
      res.send(buffer);
    } catch (err: any) {
      res.status(500).json({ detail: err.message || String(err) });
    }
  });

  app.post('/v1/tasks/:task_id/artifacts', rbacGuard('operator'), async (req: Request, res: Response) => {
    const tenantId = tenantIdOf(req);
    const report = await getTaskAsync(req.params.task_id, tenantId);
    if (!report) return res.status(404).json({ detail: 'Task not found' });
    const format = String(req.body?.format || 'pdf').toLowerCase() === 'docx' ? 'docx' : 'pdf';
    const buffer = format === 'docx' ? await generateReportDocx(report) : await generateReportPdf(report);
    const artifact = await putArtifact({
      task_id: report.task_id,
      tenant_id: tenantId,
      kind: `task_export_${format}`,
      filename: `IUIN-Report-${report.task_id}.${format}`,
      content_type:
        format === 'docx'
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'application/pdf',
      data: buffer,
    });
    res.status(201).json(artifact);
  });

  app.post('/v1/tasks/:task_id/finalize', rbacGuard('reviewer'), async (req: Request, res: Response) => {
    const body = req.body || {};
    const status = String(body.status || VerificationStatus.HUMAN_REVIEWED).toUpperCase() as VerificationStatus;
    if (!Object.values(VerificationStatus).includes(status)) {
      return res.status(400).json({ detail: 'Invalid verification status' });
    }
    const tenantId = tenantIdOf(req);
    const reviewerId = body.reviewer_node_id || req.auth?.actor_id || 'human-expert-001';
    const existing = await getTaskAsync(req.params.task_id, tenantId);
    if (!existing) return res.status(404).json({ detail: 'Task not found' });
    if (existing.knowledge?.record_id) {
      getKnowledgeStore().verifyRecord(
        existing.knowledge.record_id,
        status,
        reviewerId,
        body.review_notes || '',
        body.source_uri
      );
    }
    const updated = finalizeTaskOutcomeFromVerification(
      req.params.task_id,
      status,
      reviewerId,
      body.review_notes || '',
      tenantId
    );
    getAuditLog().record(reviewerId, 'TASK_FINALIZED', req.params.task_id, `Finalized task outcome as ${status}`, 'public', tenantId);
    res.json({ task_id: req.params.task_id, status: updated?.status, human_review_status: updated?.human_review_status, report: updated });
  });

  app.post('/v1/tasks', rbacGuard('operator'), async (req: Request, res: Response) => {
    const parsed = taskSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        detail: 'Invalid task payload',
        errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`),
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid task request',
          details: parsed.error.issues.map((i) => ({
            field: i.path.join('.') || 'body',
            reason: i.message,
          })),
          request_id: (req.headers['x-request-id'] as string) || `req-${Date.now()}`,
        },
      });
    }
    const body = parsed.data;
    const resolvedQuestion = (
      body.question ||
      body.description ||
      (body.input ? JSON.stringify(body.input) : '')
    ).trim();
    if (!resolvedQuestion) {
      return res.status(400).json({
        detail: 'Invalid task payload: question or description is required',
        errors: ['question: Required field'],
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid task request',
          details: [{ field: 'question', reason: 'question or description is required' }],
          request_id: (req.headers['x-request-id'] as string) || `req-${Date.now()}`,
        },
      });
    }
    const resolvedContext =
      body.context ||
      (body.input
        ? Object.entries(body.input)
            .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
            .join('; ')
        : undefined);
    try {
      const idempotencyKey = (req.headers['idempotency-key'] as string | undefined) || body.idempotency_key || null;
      const runAsync = body.async === true || body.execution_policy?.async === true;
      const selectionStrategy = body.selection_strategy || body.execution_policy?.selection_strategy;
      const taskRequest = {
        title: body.title,
        question: resolvedQuestion,
        context: resolvedContext,
        constraints: body.constraints || [],
        professions: body.professions || [],
        target_domains: body.target_domains || [],
        target_departments: body.target_departments || [],
        additional_requirements: body.additional_requirements,
        available_resources: body.available_resources,
        execution_mode: body.execution_mode,
        selection_strategy: selectionStrategy,
        async: runAsync,
        enable_uamie: body.enable_uamie !== false,
        output_format: body.output_format || 'structured_research_report',
        use_agents: body.use_agents !== false,
        ingest_knowledge: body.ingest_knowledge !== false,
        use_domains: body.use_domains !== false,
        use_distributed: body.use_distributed !== false,
        enable_critique_loop: body.enable_critique_loop === true,
        critique_max_rounds: body.critique_max_rounds,
        critique_consensus_threshold: body.critique_consensus_threshold,
      };

      if (runAsync) {
        const accepted = await submitCollaborativeTaskAsync(taskRequest, idempotencyKey, tenantIdOf(req));
        const isDoneReplay = accepted.deduplicated && accepted.report && accepted.report.status !== 'running';
        return res.status(isDoneReplay ? 200 : 202).json({
          task_id: accepted.task_id,
          status: accepted.status,
          deduplicated: accepted.deduplicated,
          created_at: accepted.created_at,
          links: {
            self: `/api/v1/tasks/${accepted.task_id}`,
            results: `/api/v1/tasks/${accepted.task_id}/results`,
            events: `/api/v1/events/stream?task_id=${accepted.task_id}`,
          },
          message: isDoneReplay
            ? 'Returned deduplicated task report for Idempotency-Key.'
            : 'Collaborative task accepted for asynchronous execution. Stream live progress via links.events.',
          ...(accepted.report ? { report: accepted.report } : {}),
        });
      }

      const { report, deduplicated } = await runCollaborativeTask(
        taskRequest,
        idempotencyKey,
        tenantIdOf(req)
      );
      res.json({
        task_id: report.task_id,
        status: report.status,
        deduplicated,
        created_at: report.created_at,
        links: {
          self: `/api/v1/tasks/${report.task_id}`,
          results: `/api/v1/tasks/${report.task_id}/results`,
        },
        message: deduplicated
          ? 'Returned deduplicated task report for Idempotency-Key.'
          : 'Collaborative task completed (IUIN Core + UAMIE v1.0). Review verification notes carefully.',
        report,
      });
    } catch (err: any) {
      const statusCode = err?.status || (String(err?.message || '').includes('GEMINI_API_KEY') ? 400 : 500);
      res.status(statusCode).json({ detail: err.message || String(err) });
    }
  });
}
