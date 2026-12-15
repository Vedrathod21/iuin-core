import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { secureId, sanitizeUntrustedText } from './security.js';
import { getAuditLog } from './registry.js';
import { getEventBus } from './events.js';
import { getKnowledgeStore } from './knowledge.js';
import {
  compareAndLinkClaims,
  groundClaimWithScholarlySources,
  verifyClaimNli,
  verifyMultiSourceNli,
  MultiSourceNliInput,
} from './nli.js';
import { detectScholarlySource } from './scholarly.js';
import { KnowledgeRecord, VerificationStatus } from './types.js';

export interface ReverificationPolicy {
  policy_id: string;
  tenant_id: string;
  stale_after_hours: number;
  reverify_interval_minutes: number;
  max_records_per_run: number;
  auto_reverify_enabled: boolean;
  ground_scholarly: boolean;
  last_run_at: string | null;
  updated_at: string;
}

export interface ReverificationRunItemDetail {
  record_id: string;
  title: string;
  previous_status: VerificationStatus;
  new_status: VerificationStatus;
  outcome: 'confirmed' | 'promoted' | 'contradicted' | 'contested' | 'unchanged' | 'dry_run';
  confidence: number;
  verification_id?: string | null;
  edges_created: number;
  reason: string;
}

export interface ReverificationRunRecord {
  run_id: string;
  tenant_id: string | null;
  actor_id: string;
  dry_run: boolean;
  checked_count: number;
  updated_count: number;
  contradicted_count: number;
  superseded_count: number;
  edges_created: number;
  details: ReverificationRunItemDetail[];
  started_at: string;
  completed_at: string;
}

function defaultPolicy(tenantId: string): ReverificationPolicy {
  return {
    policy_id: `rev-${tenantId}`,
    tenant_id: tenantId,
    stale_after_hours: 168,
    reverify_interval_minutes: 60,
    max_records_per_run: 25,
    auto_reverify_enabled: true,
    ground_scholarly: true,
    last_run_at: null,
    updated_at: new Date().toISOString(),
  };
}

function mapPolicyRow(r: any): ReverificationPolicy {
  return {
    policy_id: r.policy_id,
    tenant_id: r.tenant_id,
    stale_after_hours: Number(r.stale_after_hours),
    reverify_interval_minutes: Number(r.reverify_interval_minutes),
    max_records_per_run: Number(r.max_records_per_run),
    auto_reverify_enabled: Boolean(r.auto_reverify_enabled),
    ground_scholarly: Boolean(r.ground_scholarly),
    last_run_at: r.last_run_at || null,
    updated_at: r.updated_at,
  };
}

export function getReverificationPolicy(tenantId: string = 'default'): ReverificationPolicy {
  const cleanTenant = sanitizeUntrustedText(tenantId, 64) || 'default';
  const row = getDb()
    .prepare('SELECT * FROM reverification_policies WHERE tenant_id = ? LIMIT 1')
    .get(cleanTenant) as any;
  return row ? mapPolicyRow(row) : defaultPolicy(cleanTenant);
}

export function listReverificationPolicies(): ReverificationPolicy[] {
  const rows = getDb()
    .prepare('SELECT * FROM reverification_policies ORDER BY updated_at DESC')
    .all() as any[];
  const list = rows.map(mapPolicyRow);
  if (!list.some((p) => p.tenant_id === 'default')) {
    list.unshift(defaultPolicy('default'));
  }
  return list;
}

export function upsertReverificationPolicy(input: {
  tenant_id: string;
  stale_after_hours?: number;
  reverify_interval_minutes?: number;
  max_records_per_run?: number;
  auto_reverify_enabled?: boolean;
  ground_scholarly?: boolean;
  actor_id?: string;
}): ReverificationPolicy {
  const cleanTenant = sanitizeUntrustedText(input.tenant_id || 'default', 64) || 'default';
  const prev = getReverificationPolicy(cleanTenant);
  const now = new Date().toISOString();

  const clamp = (val: number | undefined, fallback: number, min: number, max: number) =>
    typeof val === 'number' && Number.isFinite(val) ? Math.max(min, Math.min(max, Math.floor(val))) : fallback;

  const policy: ReverificationPolicy = {
    policy_id: prev.policy_id.startsWith('revpol-') ? prev.policy_id : secureId('revpol'),
    tenant_id: cleanTenant,
    stale_after_hours: clamp(input.stale_after_hours, prev.stale_after_hours, 0, 8760),
    reverify_interval_minutes: clamp(input.reverify_interval_minutes, prev.reverify_interval_minutes, 1, 10080),
    max_records_per_run: clamp(input.max_records_per_run, prev.max_records_per_run, 1, 200),
    auto_reverify_enabled:
      typeof input.auto_reverify_enabled === 'boolean' ? input.auto_reverify_enabled : prev.auto_reverify_enabled,
    ground_scholarly:
      typeof input.ground_scholarly === 'boolean' ? input.ground_scholarly : prev.ground_scholarly,
    last_run_at: prev.last_run_at,
    updated_at: now,
  };

  getDb()
    .prepare(
      `INSERT INTO reverification_policies
        (policy_id, tenant_id, stale_after_hours, reverify_interval_minutes, max_records_per_run, auto_reverify_enabled, ground_scholarly, last_run_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (tenant_id) DO UPDATE SET
        stale_after_hours = excluded.stale_after_hours,
        reverify_interval_minutes = excluded.reverify_interval_minutes,
        max_records_per_run = excluded.max_records_per_run,
        auto_reverify_enabled = excluded.auto_reverify_enabled,
        ground_scholarly = excluded.ground_scholarly,
        updated_at = excluded.updated_at`
    )
    .run(
      policy.policy_id,
      policy.tenant_id,
      policy.stale_after_hours,
      policy.reverify_interval_minutes,
      policy.max_records_per_run,
      policy.auto_reverify_enabled ? 1 : 0,
      policy.ground_scholarly ? 1 : 0,
      policy.last_run_at,
      policy.updated_at
    );

  if (isPostgresActive()) {
    getPostgresAdapter().upsertReverificationPolicy(policy).catch(() => {});
  }

  getAuditLog().record(
    input.actor_id || 'admin',
    'REVERIFICATION_POLICY_UPDATED',
    policy.policy_id,
    `Updated re-verification policy for tenant '${cleanTenant}'`,
    'public',
    cleanTenant
  );

  return policy;
}

function tokenizeWords(text: string): Set<string> {
  const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'have']);
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !stop.has(w))
  );
}

function selectCandidateRecords(
  records: KnowledgeRecord[],
  policy: ReverificationPolicy,
  options?: {
    stale_after_hours?: number;
    max_records?: number;
    record_ids?: string[];
  }
): KnowledgeRecord[] {
  const nowMs = Date.now();
  const staleHours =
    options?.stale_after_hours !== undefined ? Math.max(0, options.stale_after_hours) : policy.stale_after_hours;
  const maxRecords =
    options?.max_records !== undefined
      ? Math.max(1, Math.min(200, options.max_records))
      : policy.max_records_per_run;
  const explicitIds = options?.record_ids && options.record_ids.length > 0 ? new Set(options.record_ids) : null;

  const eligible = records.filter((rec) => {
    const isSuperseded = rec.metadata?.is_latest_version === false || Boolean(rec.metadata?.superseded_by);
    if (explicitIds) {
      return explicitIds.has(rec.record_id);
    }
    if (isSuperseded) return false;
    if (staleHours === 0) return true;

    const lastCheckedIso = String(rec.metadata?.last_reverified_at || rec.created_at || '');
    const lastCheckedMs = Date.parse(lastCheckedIso);
    const isStale = Number.isNaN(lastCheckedMs) || nowMs - lastCheckedMs >= staleHours * 3_600_000;
    const needsCheck =
      rec.verification_status === VerificationStatus.UNVERIFIED ||
      rec.verification_status === VerificationStatus.PENDING ||
      rec.verification_status === VerificationStatus.PARTIALLY_SUPPORTED ||
      rec.verification_status === VerificationStatus.INSUFFICIENT_EVIDENCE;

    return isStale || needsCheck;
  });

  eligible.sort((a, b) => {
    const ta = Date.parse(String(a.metadata?.last_reverified_at || a.created_at || '')) || 0;
    const tb = Date.parse(String(b.metadata?.last_reverified_at || b.created_at || '')) || 0;
    return ta - tb;
  });

  return eligible.slice(0, maxRecords);
}

export async function runReverificationSweep(options?: {
  tenant_id?: string;
  dry_run?: boolean;
  actor_id?: string;
  stale_after_hours?: number;
  max_records?: number;
  record_ids?: string[];
  ground_scholarly?: boolean;
  respect_interval?: boolean;
}): Promise<ReverificationRunRecord> {
  const startedAt = new Date().toISOString();
  const dryRun = options?.dry_run === true;
  const actorId = options?.actor_id || 'reverification-scheduler';
  const store = getKnowledgeStore();
  const db = getDb();

  const policies = options?.tenant_id
    ? [getReverificationPolicy(options.tenant_id)]
    : listReverificationPolicies().filter((p) => {
        if (!p.auto_reverify_enabled) return false;
        if (options?.respect_interval && p.last_run_at) {
          const elapsedMs = Date.now() - Date.parse(p.last_run_at);
          if (elapsedMs < p.reverify_interval_minutes * 60_000) return false;
        }
        return true;
      });

  const details: ReverificationRunItemDetail[] = [];
  let checkedCount = 0;
  let updatedCount = 0;
  let contradictedCount = 0;
  let supersededCount = 0;
  let edgesCreated = 0;

  for (const pol of policies) {
    const allTenantRecords = store.list(undefined, pol.tenant_id);
    const candidates = selectCandidateRecords(allTenantRecords, pol, options);
    const useScholarly = options?.ground_scholarly ?? pol.ground_scholarly;

    for (const rec of candidates) {
      checkedCount += 1;
      const previousStatus = rec.verification_status;

      if (dryRun) {
        details.push({
          record_id: rec.record_id,
          title: rec.title,
          previous_status: previousStatus,
          new_status: previousStatus,
          outcome: 'dry_run',
          confidence: 0,
          edges_created: 0,
          reason: `Dry-run candidate (status=${previousStatus}, last_reverified=${rec.metadata?.last_reverified_at || 'never'}).`,
        });
        continue;
      }

      const claimText = (rec.claims && rec.claims[0]) || rec.title;
      const claimWords = tokenizeWords(`${rec.title} ${claimText}`);
      const evidenceItems = store.listEvidenceForRecord(rec.record_id);

      const dois: string[] = [];
      const arxivIds: string[] = [];
      const inlineSources: MultiSourceNliInput[] = [];

      const maybeAddSourceUri = (uri?: string | null, extraText?: string, title?: string | null) => {
        if (!uri) return;
        const detected = detectScholarlySource(uri);
        if (detected) {
          if (detected.provider === 'crossref' && !dois.includes(detected.identifier)) {
            dois.push(detected.identifier);
          } else if (detected.provider === 'arxiv' && !arxivIds.includes(detected.identifier)) {
            arxivIds.push(detected.identifier);
          }
          return;
        }
        inlineSources.push({
          source_uri: uri,
          source_title: title || null,
          evidence_text: extraText || '',
        });
      };

      if (typeof rec.metadata?.source_uri === 'string') {
        maybeAddSourceUri(rec.metadata.source_uri, rec.content, rec.title);
      }
      if (typeof rec.metadata?.doi === 'string' && !dois.includes(rec.metadata.doi)) {
        dois.push(rec.metadata.doi);
      }
      if (typeof rec.metadata?.arxiv_id === 'string' && !arxivIds.includes(rec.metadata.arxiv_id)) {
        arxivIds.push(rec.metadata.arxiv_id);
      }

      for (const ev of evidenceItems) {
        const noteText =
          ev.note && !ev.note.startsWith('Pending evidence retrieval') ? ev.note : '';
        const evBody = String(ev.data?.evidence_text || noteText || '').trim();
        if (typeof ev.data?.doi === 'string' && !dois.includes(ev.data.doi)) {
          dois.push(ev.data.doi);
        }
        if (typeof ev.data?.arxiv_id === 'string' && !arxivIds.includes(ev.data.arxiv_id)) {
          arxivIds.push(ev.data.arxiv_id);
        }
        if (ev.source_uri) {
          maybeAddSourceUri(ev.source_uri, evBody || rec.content, ev.source_title);
        } else if (evBody.length >= 15) {
          inlineSources.push({
            source_id: ev.evidence_id,
            source_title: ev.source_title || null,
            evidence_text: evBody,
          });
        }
      }

      let recordEdgesCreated = 0;
      let outcome: ReverificationRunItemDetail['outcome'] = 'unchanged';
      let newStatus: VerificationStatus = previousStatus;
      let confidence = 0.5;
      let verificationId: string | null = null;
      let reason = 'No new contradicting or confirming evidence discovered.';

      const hasExplicitScholarlyIds = dois.length > 0 || arxivIds.length > 0;
      const shouldSearchScholarly =
        useScholarly && (hasExplicitScholarlyIds || options?.ground_scholarly === true);

      if (shouldSearchScholarly) {
        const grounded = await groundClaimWithScholarlySources({
          claim_text: claimText,
          query: typeof rec.metadata?.scholarly_query === 'string' ? rec.metadata.scholarly_query : rec.title,
          dois,
          arxiv_ids: arxivIds,
          limit: 3,
          claim_id: rec.evidence_ids?.[0] || null,
          record_id: rec.record_id,
          tenant_id: pol.tenant_id,
        });

        if (grounded.multi_nli) {
          const mn = grounded.multi_nli;
          recordEdgesCreated += mn.lineage_edges_created?.length || 0;
          confidence = mn.aggregate_confidence;
          verificationId = mn.multi_id;

          if (mn.consensus_label === 'contradicted') {
            newStatus = VerificationStatus.CONTRADICTED;
            outcome = 'contradicted';
            contradictedCount += 1;
            reason = `Scholarly grounding detected contradiction across ${mn.sources.length} source(s) (conf=${confidence}).`;
          } else if (mn.has_conflict) {
            newStatus = VerificationStatus.PARTIALLY_SUPPORTED;
            outcome = 'contested';
            contradictedCount += 1;
            reason = `Scholarly grounding detected conflicting evidence across ${mn.sources.length} source(s).`;
          } else if (mn.consensus_label === 'entailed') {
            if (
              previousStatus === VerificationStatus.UNVERIFIED ||
              previousStatus === VerificationStatus.PENDING ||
              previousStatus === VerificationStatus.INSUFFICIENT_EVIDENCE ||
              previousStatus === VerificationStatus.PARTIALLY_SUPPORTED
            ) {
              newStatus =
                mn.average_citation_quality >= 0.48
                  ? VerificationStatus.SUPPORTED
                  : VerificationStatus.PARTIALLY_SUPPORTED;
              outcome = newStatus === VerificationStatus.SUPPORTED ? 'promoted' : 'confirmed';
            } else {
              outcome = 'confirmed';
            }
            reason = `Scholarly grounding entailed claim (cq=${mn.average_citation_quality}, conf=${confidence}).`;
          }
        }
      }

      if (inlineSources.length > 0 && outcome !== 'contradicted') {
        const multi = await verifyMultiSourceNli({
          claim_text: claimText,
          sources: inlineSources.slice(0, 5),
          claim_id: rec.evidence_ids?.[0] || null,
          record_id: rec.record_id,
          tenant_id: pol.tenant_id,
          verify_citations: false,
        });
        recordEdgesCreated += multi.lineage_edges_created?.length || 0;
        confidence = Math.max(confidence, multi.aggregate_confidence);
        verificationId = verificationId || multi.multi_id;

        if (multi.consensus_label === 'contradicted') {
          newStatus = VerificationStatus.CONTRADICTED;
          outcome = 'contradicted';
          contradictedCount += 1;
          reason = `Source evidence contradicted claim (${multi.sources.length} source(s)).`;
        } else if (multi.has_conflict && outcome !== 'contested') {
          newStatus = VerificationStatus.PARTIALLY_SUPPORTED;
          outcome = 'contested';
          contradictedCount += 1;
          reason = 'Inline/URI evidence sources disagree.';
        } else if (multi.consensus_label === 'entailed' && outcome === 'unchanged') {
          if (
            previousStatus === VerificationStatus.UNVERIFIED ||
            previousStatus === VerificationStatus.PENDING ||
            previousStatus === VerificationStatus.INSUFFICIENT_EVIDENCE
          ) {
            newStatus =
              multi.average_citation_quality >= 0.48
                ? VerificationStatus.SUPPORTED
                : VerificationStatus.PARTIALLY_SUPPORTED;
            outcome = newStatus === VerificationStatus.SUPPORTED ? 'promoted' : 'confirmed';
          } else {
            outcome = 'confirmed';
          }
          reason = `Inline/URI evidence confirmed claim (cq=${multi.average_citation_quality}).`;
        }
      }

      // Cross-check against active peer records in the same tenant & domain
      if (outcome !== 'contradicted') {
        const peers = allTenantRecords.filter((p) => {
          if (p.record_id === rec.record_id) return false;
          if (p.domain !== rec.domain) return false;
          if (p.metadata?.is_latest_version === false || p.metadata?.superseded_by) return false;
          if (p.metadata?.supersedes_record_id === rec.record_id || rec.metadata?.supersedes_record_id === p.record_id) {
            return false;
          }
          if (
            p.verification_status !== VerificationStatus.SUPPORTED &&
            p.verification_status !== VerificationStatus.HUMAN_REVIEWED
          ) {
            return false;
          }
          const peerWords = tokenizeWords(`${p.title} ${p.claims?.[0] || ''}`);
          let overlap = 0;
          for (const w of claimWords) {
            if (peerWords.has(w)) overlap += 1;
          }
          return overlap >= 2;
        });

        for (const peer of peers.slice(0, 3)) {
          const cmp = await compareAndLinkClaims({
            source_record_id: rec.record_id,
            source_claim_text: claimText,
            source_claim_id: rec.evidence_ids?.[0] || null,
            target_record_id: peer.record_id,
            target_claim_text: peer.claims?.[0] || peer.content || peer.title,
            target_claim_id: peer.evidence_ids?.[0] || null,
            tenant_id: pol.tenant_id,
          });
          if (cmp.lineage_edge) recordEdgesCreated += 1;
          verificationId = verificationId || cmp.verification.verification_id;

          if (cmp.verification.label === 'contradicted') {
            newStatus =
              previousStatus === VerificationStatus.SUPPORTED || previousStatus === VerificationStatus.HUMAN_REVIEWED
                ? VerificationStatus.PARTIALLY_SUPPORTED
                : VerificationStatus.CONTRADICTED;
            outcome = 'contradicted';
            contradictedCount += 1;
            confidence = cmp.verification.confidence;
            reason = `Peer record ${peer.record_id} contradicted claim: ${cmp.verification.rationale}`;
            break;
          } else if (
            cmp.verification.label === 'entailed' &&
            (peer.verification_status === VerificationStatus.SUPPORTED ||
              peer.verification_status === VerificationStatus.HUMAN_REVIEWED) &&
            outcome === 'unchanged'
          ) {
            if (
              previousStatus === VerificationStatus.UNVERIFIED ||
              previousStatus === VerificationStatus.PENDING ||
              previousStatus === VerificationStatus.INSUFFICIENT_EVIDENCE
            ) {
              newStatus = VerificationStatus.SUPPORTED;
              outcome = 'promoted';
            } else {
              outcome = 'confirmed';
            }
            confidence = Math.max(confidence, cmp.verification.confidence);
            reason = `Corroborated by verified peer record ${peer.record_id}.`;
          }
        }
      }

      // Fallback self-consistency check on record's own content if still unchanged and UNVERIFIED
      if (outcome === 'unchanged' && rec.content.trim().length >= 25 && inlineSources.length === 0) {
        const selfCheck = await verifyClaimNli({
          claim_text: claimText,
          evidence_text: rec.content,
          record_id: rec.record_id,
          claim_id: rec.evidence_ids?.[0] || null,
          tenant_id: pol.tenant_id,
          verify_citation: false,
          emit_lineage: false,
        });
        verificationId = verificationId || selfCheck.verification_id;
        confidence = selfCheck.confidence;
        if (selfCheck.label === 'contradicted') {
          newStatus = VerificationStatus.CONTRADICTED;
          outcome = 'contradicted';
          contradictedCount += 1;
          reason = `Internal claim-content contradiction detected: ${selfCheck.rationale}`;
        }
      }

      const nowIso = new Date().toISOString();
      if (newStatus !== previousStatus) {
        updatedCount += 1;
      }
      if (rec.metadata?.superseded_by) {
        supersededCount += 1;
      }
      edgesCreated += recordEdgesCreated;

      rec.verification_status = newStatus;
      rec.metadata = {
        ...(rec.metadata || {}),
        last_reverified_at: nowIso,
        reverification_count: Number(rec.metadata?.reverification_count || 0) + 1,
        last_reverification_outcome: outcome,
        ...(newStatus === VerificationStatus.SUPPORTED ? { epistemic_class: 'VERIFIED' } : {}),
      };
      store.persistRecord(rec, pol.tenant_id);

      details.push({
        record_id: rec.record_id,
        title: rec.title,
        previous_status: previousStatus,
        new_status: newStatus,
        outcome,
        confidence: Math.round(confidence * 1000) / 1000,
        verification_id: verificationId,
        edges_created: recordEdgesCreated,
        reason,
      });
    }

    if (!dryRun) {
      const nowIso = new Date().toISOString();
      if (getDb().prepare('SELECT 1 FROM reverification_policies WHERE tenant_id = ?').get(pol.tenant_id)) {
        db.prepare('UPDATE reverification_policies SET last_run_at = ?, updated_at = ? WHERE tenant_id = ?').run(
          nowIso,
          nowIso,
          pol.tenant_id
        );
      } else {
        db.prepare(
          `INSERT OR IGNORE INTO reverification_policies
            (policy_id, tenant_id, stale_after_hours, reverify_interval_minutes, max_records_per_run, auto_reverify_enabled, ground_scholarly, last_run_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          pol.policy_id,
          pol.tenant_id,
          pol.stale_after_hours,
          pol.reverify_interval_minutes,
          pol.max_records_per_run,
          pol.auto_reverify_enabled ? 1 : 0,
          pol.ground_scholarly ? 1 : 0,
          nowIso,
          nowIso
        );
      }
    }
  }

  const completedAt = new Date().toISOString();
  const run: ReverificationRunRecord = {
    run_id: secureId('revrun'),
    tenant_id: options?.tenant_id || null,
    actor_id: actorId,
    dry_run: dryRun,
    checked_count: checkedCount,
    updated_count: updatedCount,
    contradicted_count: contradictedCount,
    superseded_count: supersededCount,
    edges_created: edgesCreated,
    details,
    started_at: startedAt,
    completed_at: completedAt,
  };

  db.prepare(
    `INSERT INTO reverification_runs
      (run_id, tenant_id, actor_id, dry_run, checked_count, updated_count, contradicted_count, superseded_count, edges_created, details_json, started_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    run.run_id,
    run.tenant_id,
    run.actor_id,
    run.dry_run ? 1 : 0,
    run.checked_count,
    run.updated_count,
    run.contradicted_count,
    run.superseded_count,
    run.edges_created,
    JSON.stringify(run.details),
    run.started_at,
    run.completed_at
  );

  if (isPostgresActive()) {
    getPostgresAdapter().insertReverificationRun(run).catch(() => {});
  }

  getAuditLog().record(
    actorId,
    dryRun ? 'REVERIFICATION_SWEEP_DRY_RUN' : 'REVERIFICATION_SWEEP_EXECUTED',
    run.run_id,
    `Re-verification sweep checked=${checkedCount}, updated=${updatedCount}, contradicted=${contradictedCount}, edges=${edgesCreated}`,
    'public',
    options?.tenant_id || 'default'
  );
  getEventBus().publish(
    'knowledge.reverification_completed',
    actorId,
    run.run_id,
    `Re-verification sweep ${dryRun ? '(dry-run) ' : ''}checked ${checkedCount} record(s), updated ${updatedCount}, created ${edgesCreated} lineage edge(s)`
  );

  return run;
}

export function listReverificationRuns(tenantId?: string, limit: number = 30): ReverificationRunRecord[] {
  const safeLimit = Math.max(1, Math.min(200, limit));
  const db = getDb();
  const rows = tenantId
    ? (db
        .prepare('SELECT * FROM reverification_runs WHERE tenant_id = ? OR tenant_id IS NULL ORDER BY completed_at DESC LIMIT ?')
        .all(tenantId, safeLimit) as any[])
    : (db.prepare('SELECT * FROM reverification_runs ORDER BY completed_at DESC LIMIT ?').all(safeLimit) as any[]);

  return rows.map((r) => ({
    run_id: r.run_id,
    tenant_id: r.tenant_id,
    actor_id: r.actor_id,
    dry_run: Boolean(r.dry_run),
    checked_count: Number(r.checked_count),
    updated_count: Number(r.updated_count),
    contradicted_count: Number(r.contradicted_count),
    superseded_count: Number(r.superseded_count),
    edges_created: Number(r.edges_created),
    details: JSON.parse(r.details_json || '[]'),
    started_at: r.started_at,
    completed_at: r.completed_at,
  }));
}

let reverificationTimer: NodeJS.Timeout | null = null;
let schedulerIntervalMs: number | null = null;
let schedulerRunningSweep = false;

export function startReverificationScheduler(intervalMs: number = 15 * 60 * 1000): void {
  if (reverificationTimer || process.env.NODE_ENV === 'test') return;
  const boundedMs = Math.max(30_000, intervalMs);
  schedulerIntervalMs = boundedMs;
  reverificationTimer = setInterval(async () => {
    if (schedulerRunningSweep) return;
    schedulerRunningSweep = true;
    try {
      await runReverificationSweep({
        actor_id: 'reverification-scheduler',
        respect_interval: true,
      });
    } catch {
      // background scheduler must never crash server
    } finally {
      schedulerRunningSweep = false;
    }
  }, boundedMs);
  if (typeof reverificationTimer.unref === 'function') {
    reverificationTimer.unref();
  }
}

export function stopReverificationScheduler(): void {
  if (reverificationTimer) {
    clearInterval(reverificationTimer);
    reverificationTimer = null;
    schedulerIntervalMs = null;
  }
}

export function getReverificationSchedulerStatus() {
  return {
    active: reverificationTimer !== null,
    interval_ms: schedulerIntervalMs,
    sweep_in_progress: schedulerRunningSweep,
  };
}
