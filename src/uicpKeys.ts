import crypto from 'crypto';
import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { secureId, sanitizeUntrustedText } from './security.js';
import { getAuditLog } from './registry.js';
import { getEventBus } from './events.js';

export type NodeKeyStatus = 'active' | 'grace' | 'revoked';

export interface NodeSigningKeyPublic {
  key_id: string;
  node_id: string;
  tenant_id: string;
  algorithm: 'Ed25519';
  public_key_pem: string;
  fingerprint_sha256: string;
  status: NodeKeyStatus;
  version: number;
  expires_at: string | null;
  rotated_from_key_id: string | null;
  created_at: string;
  revoked_at: string | null;
  has_managed_private_key: boolean;
}

const EPHEMERAL_WRAP_KEY = crypto.randomBytes(32);

function getKeyWrapSecret(): Buffer {
  const raw =
    process.env.UICP_SIGNING_SECRET?.trim() ||
    process.env.JWT_SECRET?.trim() ||
    process.env.API_KEY?.trim();
  if (raw) {
    return crypto.createHash('sha256').update(`uicp-wrap:${raw}`).digest();
  }
  return EPHEMERAL_WRAP_KEY;
}

function wrapPrivateKeyPem(privatePem: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKeyWrapSecret(), iv);
  const encrypted = Buffer.concat([cipher.update(privatePem, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function unwrapPrivateKeyPem(wrapped: string): string | null {
  try {
    const parts = wrapped.split(':');
    if (parts.length !== 3) return null;
    const [ivHex, tagHex, ctHex] = parts;
    const decipher = crypto.createDecipheriv('aes-256-gcm', getKeyWrapSecret(), Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(ctHex, 'hex')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return null;
  }
}

export function computePublicKeyFingerprint(publicKeyPem: string): string {
  const keyObj = crypto.createPublicKey(publicKeyPem);
  if (keyObj.asymmetricKeyType !== 'ed25519') {
    throw new Error(`Unsupported key algorithm '${keyObj.asymmetricKeyType}'; expected ed25519`);
  }
  const der = keyObj.export({ type: 'spki', format: 'der' }) as Buffer;
  return crypto.createHash('sha256').update(der).digest('hex');
}

function mapRow(r: any): NodeSigningKeyPublic {
  return {
    key_id: r.key_id,
    node_id: r.node_id,
    tenant_id: r.tenant_id || 'default',
    algorithm: 'Ed25519',
    public_key_pem: r.public_key_pem,
    fingerprint_sha256: r.fingerprint_sha256,
    status: r.status as NodeKeyStatus,
    version: Number(r.version || 1),
    expires_at: r.expires_at || null,
    rotated_from_key_id: r.rotated_from_key_id || null,
    created_at: r.created_at,
    revoked_at: r.revoked_at || null,
    has_managed_private_key: Boolean(r.private_key_wrapped),
  };
}

function persistKeyRow(row: {
  key_id: string;
  node_id: string;
  tenant_id: string;
  algorithm: string;
  public_key_pem: string;
  private_key_wrapped: string | null;
  fingerprint_sha256: string;
  status: NodeKeyStatus;
  version: number;
  expires_at: string | null;
  rotated_from_key_id: string | null;
  created_at: string;
  revoked_at: string | null;
}) {
  getDb()
    .prepare(
      `INSERT INTO node_signing_keys
        (key_id, node_id, tenant_id, algorithm, public_key_pem, private_key_wrapped, fingerprint_sha256, status, version, expires_at, rotated_from_key_id, created_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (key_id) DO UPDATE SET
        status = excluded.status,
        expires_at = excluded.expires_at,
        revoked_at = excluded.revoked_at`
    )
    .run(
      row.key_id,
      row.node_id,
      row.tenant_id,
      row.algorithm,
      row.public_key_pem,
      row.private_key_wrapped,
      row.fingerprint_sha256,
      row.status,
      row.version,
      row.expires_at,
      row.rotated_from_key_id,
      row.created_at,
      row.revoked_at
    );

  if (isPostgresActive()) {
    getPostgresAdapter().upsertNodeSigningKey(row).catch(() => {});
  }
}

export function provisionNodeEd25519Key(
  nodeId: string,
  options?: {
    tenant_id?: string;
    public_key_pem?: string;
    actor_id?: string;
    expires_in_days?: number;
  }
): { key: NodeSigningKeyPublic; private_key_pem?: string } {
  const cleanNodeId = sanitizeUntrustedText(nodeId, 120);
  if (!cleanNodeId) throw new Error('node_id is required');
  const tenantId = sanitizeUntrustedText(options?.tenant_id || 'default', 64) || 'default';
  const db = getDb();

  const existingMax = db
    .prepare('SELECT MAX(version) as max_ver FROM node_signing_keys WHERE node_id = ? AND tenant_id = ?')
    .get(cleanNodeId, tenantId) as { max_ver: number | null } | undefined;
  const nextVersion = Number(existingMax?.max_ver || 0) + 1;

  // Demote any existing active key for this node to grace (1h) unless rotated explicitly
  const existingActive = db
    .prepare("SELECT key_id FROM node_signing_keys WHERE node_id = ? AND tenant_id = ? AND status = 'active'")
    .all(cleanNodeId, tenantId) as Array<{ key_id: string }>;

  let rotatedFrom: string | null = null;
  if (existingActive.length > 0) {
    rotatedFrom = existingActive[0].key_id;
    const graceExp = new Date(Date.now() + 3600 * 1000).toISOString();
    db.prepare(
      "UPDATE node_signing_keys SET status = 'grace', expires_at = COALESCE(expires_at, ?) WHERE node_id = ? AND tenant_id = ? AND status = 'active'"
    ).run(graceExp, cleanNodeId, tenantId);
  }

  let publicPem: string;
  let privatePem: string | undefined;
  let wrappedPrivate: string | null = null;

  if (options?.public_key_pem) {
    publicPem = options.public_key_pem.trim();
  } else {
    const pair = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    publicPem = pair.publicKey;
    privatePem = pair.privateKey;
    wrappedPrivate = wrapPrivateKeyPem(pair.privateKey);
  }

  const fingerprint = computePublicKeyFingerprint(publicPem);
  const now = new Date().toISOString();
  const expiresAt =
    typeof options?.expires_in_days === 'number' && options.expires_in_days > 0
      ? new Date(Date.now() + options.expires_in_days * 86400 * 1000).toISOString()
      : null;

  const keyId = secureId('edkey');
  const row = {
    key_id: keyId,
    node_id: cleanNodeId,
    tenant_id: tenantId,
    algorithm: 'Ed25519' as const,
    public_key_pem: publicPem,
    private_key_wrapped: wrappedPrivate,
    fingerprint_sha256: fingerprint,
    status: 'active' as NodeKeyStatus,
    version: nextVersion,
    expires_at: expiresAt,
    rotated_from_key_id: rotatedFrom,
    created_at: now,
    revoked_at: null,
  };

  persistKeyRow(row);
  getAuditLog().record(
    options?.actor_id || 'uicp-security',
    'UICP_NODE_KEY_PROVISIONED',
    keyId,
    `Provisioned Ed25519 v${nextVersion} key for node '${cleanNodeId}' (fp=${fingerprint.slice(0, 12)})`,
    'public',
    tenantId
  );
  getEventBus().publish(
    'uicp.key_provisioned',
    options?.actor_id || 'uicp-security',
    cleanNodeId,
    `Ed25519 key ${keyId} (v${nextVersion}) provisioned for ${cleanNodeId}`
  );

  return {
    key: mapRow(row),
    ...(privatePem ? { private_key_pem: privatePem } : {}),
  };
}

export function rotateNodeEd25519Key(
  nodeId: string,
  options?: {
    tenant_id?: string;
    public_key_pem?: string;
    grace_period_seconds?: number;
    actor_id?: string;
  }
): {
  key: NodeSigningKeyPublic;
  previous_key_id: string | null;
  grace_expires_at: string | null;
  private_key_pem?: string;
} {
  const cleanNodeId = sanitizeUntrustedText(nodeId, 120);
  const tenantId = sanitizeUntrustedText(options?.tenant_id || 'default', 64) || 'default';
  const graceSeconds =
    typeof options?.grace_period_seconds === 'number' ? Math.max(0, options.grace_period_seconds) : 3600;
  const db = getDb();

  const currentActive = db
    .prepare(
      "SELECT * FROM node_signing_keys WHERE node_id = ? AND tenant_id = ? AND status = 'active' ORDER BY version DESC LIMIT 1"
    )
    .get(cleanNodeId, tenantId) as any;

  let prevKeyId: string | null = null;
  let graceExpiresAt: string | null = null;
  if (currentActive) {
    prevKeyId = currentActive.key_id;
    const nowIso = new Date().toISOString();
    if (graceSeconds === 0) {
      db.prepare("UPDATE node_signing_keys SET status = 'revoked', revoked_at = ? WHERE key_id = ?").run(
        nowIso,
        prevKeyId
      );
    } else {
      graceExpiresAt = new Date(Date.now() + graceSeconds * 1000).toISOString();
      db.prepare("UPDATE node_signing_keys SET status = 'grace', expires_at = ? WHERE key_id = ?").run(
        graceExpiresAt,
        prevKeyId
      );
    }
  }

  const provisioned = provisionNodeEd25519Key(cleanNodeId, {
    tenant_id: tenantId,
    public_key_pem: options?.public_key_pem,
    actor_id: options?.actor_id,
  });

  if (prevKeyId) {
    db.prepare('UPDATE node_signing_keys SET rotated_from_key_id = ? WHERE key_id = ?').run(
      prevKeyId,
      provisioned.key.key_id
    );
    provisioned.key.rotated_from_key_id = prevKeyId;
  }

  getAuditLog().record(
    options?.actor_id || 'uicp-security',
    'UICP_NODE_KEY_ROTATED',
    provisioned.key.key_id,
    `Rotated Ed25519 key for '${cleanNodeId}' (from=${prevKeyId || 'none'}, grace=${graceSeconds}s)`,
    'public',
    tenantId
  );
  getEventBus().publish(
    'uicp.key_rotated',
    options?.actor_id || 'uicp-security',
    cleanNodeId,
    `Rotated Ed25519 key for ${cleanNodeId} -> ${provisioned.key.key_id}`
  );

  return {
    key: provisioned.key,
    previous_key_id: prevKeyId,
    grace_expires_at: graceExpiresAt,
    ...(provisioned.private_key_pem ? { private_key_pem: provisioned.private_key_pem } : {}),
  };
}

export function revokeNodeEd25519Key(keyId: string, tenantId?: string, actorId: string = 'admin'): boolean {
  const nowIso = new Date().toISOString();
  const db = getDb();
  const res = tenantId
    ? db
        .prepare("UPDATE node_signing_keys SET status = 'revoked', revoked_at = ? WHERE key_id = ? AND tenant_id = ?")
        .run(nowIso, keyId, tenantId)
    : db.prepare("UPDATE node_signing_keys SET status = 'revoked', revoked_at = ? WHERE key_id = ?").run(nowIso, keyId);

  if (res.changes > 0) {
    getAuditLog().record(actorId, 'UICP_NODE_KEY_REVOKED', keyId, 'Revoked Ed25519 node signing key', 'public', tenantId || 'default');
    getEventBus().publish('uicp.key_revoked', actorId, keyId, `Revoked node signing key ${keyId}`);
    return true;
  }
  return false;
}

export function listNodeEd25519Keys(options?: { node_id?: string; tenant_id?: string }): NodeSigningKeyPublic[] {
  const db = getDb();
  let sql = 'SELECT * FROM node_signing_keys WHERE 1=1';
  const params: any[] = [];
  if (options?.node_id) {
    sql += ' AND node_id = ?';
    params.push(options.node_id);
  }
  if (options?.tenant_id) {
    sql += ' AND tenant_id = ?';
    params.push(options.tenant_id);
  }
  sql += ' ORDER BY created_at DESC';
  const rows = db.prepare(sql).all(...params) as any[];
  return rows.map(mapRow);
}

export function getActiveNodeSigningMaterial(
  nodeId: string,
  tenantId: string = 'default',
  keyId?: string
): { key: NodeSigningKeyPublic; private_key_pem: string | null } | null {
  const db = getDb();
  const row = keyId
    ? (db.prepare('SELECT * FROM node_signing_keys WHERE key_id = ? LIMIT 1').get(keyId) as any)
    : (db
        .prepare(
          "SELECT * FROM node_signing_keys WHERE node_id = ? AND tenant_id = ? AND status = 'active' ORDER BY version DESC LIMIT 1"
        )
        .get(nodeId, tenantId) as any);
  if (!row) return null;
  const unwrapped = row.private_key_wrapped ? unwrapPrivateKeyPem(row.private_key_wrapped) : null;
  return { key: mapRow(row), private_key_pem: unwrapped };
}

export function verifyNodeEd25519Signature(params: {
  source_node_id: string;
  key_id?: string;
  canonical_payload: string;
  signature_base64: string;
}): { valid: boolean; reason?: string; error_code?: string; key_id?: string; key_status?: string } {
  if (!params.signature_base64) {
    return { valid: false, reason: 'Missing Ed25519 signature', error_code: 'INVALID_SIGNATURE' };
  }
  const db = getDb();
  const row = params.key_id
    ? (db.prepare('SELECT * FROM node_signing_keys WHERE key_id = ? LIMIT 1').get(params.key_id) as any)
    : (db
        .prepare(
          "SELECT * FROM node_signing_keys WHERE node_id = ? AND status IN ('active', 'grace') ORDER BY version DESC LIMIT 1"
        )
        .get(params.source_node_id) as any);

  if (!row) {
    return {
      valid: false,
      reason: `No Ed25519 key registered for node '${params.source_node_id}'`,
      error_code: 'UNKNOWN_KEY',
    };
  }

  if (row.node_id !== params.source_node_id) {
    return {
      valid: false,
      reason: `Key '${row.key_id}' belongs to '${row.node_id}', not '${params.source_node_id}'`,
      error_code: 'KEY_NODE_MISMATCH',
    };
  }

  if (row.status === 'revoked') {
    return {
      valid: false,
      reason: `Ed25519 key '${row.key_id}' has been revoked`,
      error_code: 'KEY_REVOKED',
      key_id: row.key_id,
      key_status: row.status,
    };
  }

  if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) {
    return {
      valid: false,
      reason: `Ed25519 key '${row.key_id}' grace/validity window expired at ${row.expires_at}`,
      error_code: 'KEY_EXPIRED',
      key_id: row.key_id,
      key_status: row.status,
    };
  }

  try {
    const ok = crypto.verify(
      null,
      Buffer.from(params.canonical_payload, 'utf8'),
      row.public_key_pem,
      Buffer.from(params.signature_base64, 'base64')
    );
    if (!ok) {
      return {
        valid: false,
        reason: `Ed25519 signature verification failed for key '${row.key_id}'`,
        error_code: 'INVALID_SIGNATURE',
        key_id: row.key_id,
        key_status: row.status,
      };
    }
    return { valid: true, key_id: row.key_id, key_status: row.status };
  } catch (err: any) {
    return {
      valid: false,
      reason: `Malformed Ed25519 signature or key: ${err?.message || String(err)}`,
      error_code: 'INVALID_SIGNATURE',
      key_id: row.key_id,
    };
  }
}

export function signCanonicalWithEd25519(canonicalPayload: string, privateKeyPem: string): string {
  return crypto.sign(null, Buffer.from(canonicalPayload, 'utf8'), privateKeyPem).toString('base64');
}
