import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { secureId } from './security.js';

export interface ArtifactRecord {
  artifact_id: string;
  task_id: string | null;
  tenant_id: string;
  kind: string;
  filename: string;
  content_type: string;
  byte_size: number;
  sha256: string;
  storage_backend: 's3' | 'local';
  s3_bucket: string | null;
  s3_key: string | null;
  local_path: string | null;
  metadata: Record<string, any>;
  created_at: string;
}

const memoryArtifactBlobs = new Map<string, Buffer>();

export function isS3Configured(): boolean {
  return Boolean(
    process.env.S3_BUCKET?.trim() &&
      process.env.S3_ACCESS_KEY_ID?.trim() &&
      process.env.S3_SECRET_ACCESS_KEY?.trim()
  );
}

function getS3Config() {
  const region = process.env.S3_REGION?.trim() || 'us-east-1';
  const bucket = process.env.S3_BUCKET?.trim() || '';
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim() || '';
  const endpoint =
    process.env.S3_ENDPOINT?.trim() || `https://s3.${region}.amazonaws.com`;
  const forcePathStyle =
    process.env.S3_FORCE_PATH_STYLE === 'true' ||
    Boolean(process.env.S3_ENDPOINT?.trim());
  return { region, bucket, accessKeyId, secretAccessKey, endpoint, forcePathStyle };
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function encodeS3Path(key: string): string {
  return key
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

export function buildSignedS3Request(params: {
  method: 'PUT' | 'GET' | 'HEAD' | 'DELETE';
  key: string;
  body?: Buffer;
  contentType?: string;
  now?: Date;
}): {
  url: string;
  headers: Record<string, string>;
  bucket: string;
} {
  const cfg = getS3Config();
  const base = new URL(cfg.endpoint);
  const cleanKey = params.key.replace(/^\/+/, '');
  const encodedKey = encodeS3Path(cleanKey);

  let host = base.host;
  let canonicalUri: string;
  if (cfg.forcePathStyle) {
    const prefix = base.pathname.replace(/\/$/, '');
    canonicalUri = `${prefix}/${encodeURIComponent(cfg.bucket)}/${encodedKey}`;
  } else {
    host = `${cfg.bucket}.${base.host}`;
    const prefix = base.pathname.replace(/\/$/, '');
    canonicalUri = `${prefix}/${encodedKey}`;
  }

  const targetUrl = `${base.protocol}//${host}${canonicalUri}`;
  const now = params.now || new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(params.body || Buffer.alloc(0));

  const signedHeaderMap: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (params.contentType && params.method === 'PUT') {
    signedHeaderMap['content-type'] = params.contentType;
  }

  const sortedNames = Object.keys(signedHeaderMap).sort();
  const canonicalHeaders = sortedNames.map((k) => `${k}:${signedHeaderMap[k]}\n`).join('');
  const signedHeaders = sortedNames.join(';');

  const canonicalRequest = [
    params.method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, cfg.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto
    .createHmac('sha256', kSigning)
    .update(stringToSign, 'utf8')
    .digest('hex');

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const headers: Record<string, string> = {
    Authorization: authorization,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (params.contentType && params.method === 'PUT') {
    headers['Content-Type'] = params.contentType;
  }

  return { url: targetUrl, headers, bucket: cfg.bucket };
}

function resolveLocalArtifactDir(): string | null {
  const custom = process.env.IUIN_ARTIFACTS_DIR?.trim();
  if (custom) return path.resolve(custom);
  if (process.env.IUIN_DB_PATH?.trim() === ':memory:') {
    return null; // Keep in-memory during ephemeral unit tests
  }
  if (process.env.VERCEL) {
    return path.join(os.tmpdir(), 'iuin-data', 'artifacts');
  }
  return path.resolve(process.cwd(), 'data', 'artifacts');
}

export function sanitizeFilename(name: string): string {
  const base = path.basename(String(name || 'artifact.bin').replace(/\\/g, '/'));
  const cleaned = base
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^[._-]+/, '');
  return cleaned.slice(0, 120) || 'artifact.bin';
}

export async function putArtifact(params: {
  task_id?: string | null;
  tenant_id?: string;
  kind: string;
  filename: string;
  content_type: string;
  data: Buffer;
  metadata?: Record<string, any>;
}): Promise<ArtifactRecord> {
  const tenantId = params.tenant_id || 'default';
  const artifactId = secureId('art');
  const safeName = sanitizeFilename(params.filename);
  const s3Key = `tenants/${tenantId}/${params.kind}/${artifactId}-${safeName}`;
  const digest = sha256Hex(params.data);
  const createdAt = new Date().toISOString();

  let backend: 's3' | 'local' = 'local';
  let s3Bucket: string | null = null;
  let storedS3Key: string | null = null;
  let localPath: string | null = null;
  const meta: Record<string, any> = { ...(params.metadata || {}) };

  if (isS3Configured()) {
    try {
      const signed = buildSignedS3Request({
        method: 'PUT',
        key: s3Key,
        body: params.data,
        contentType: params.content_type,
      });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const resp = await fetch(signed.url, {
          method: 'PUT',
          headers: {
            ...signed.headers,
            'Content-Length': String(params.data.length),
          },
          body: new Uint8Array(params.data),
          signal: controller.signal,
        });
        if (!resp.ok) {
          throw new Error(`S3 PUT failed with HTTP ${resp.status}`);
        }
        backend = 's3';
        s3Bucket = signed.bucket;
        storedS3Key = s3Key;
        meta.etag = resp.headers.get('etag') || undefined;
      } finally {
        clearTimeout(timer);
      }
    } catch (err: any) {
      meta.s3_fallback_reason = err?.message || String(err);
    }
  }

  if (backend === 'local') {
    const dir = resolveLocalArtifactDir();
    if (dir) {
      const tenantDir = path.join(dir, tenantId.replace(/[^a-zA-Z0-9_-]/g, '_'));
      fs.mkdirSync(tenantDir, { recursive: true });
      const filePath = path.join(tenantDir, `${artifactId}-${safeName}`);
      fs.writeFileSync(filePath, params.data);
      localPath = filePath;
    } else {
      memoryArtifactBlobs.set(artifactId, Buffer.from(params.data));
      localPath = `memory://${artifactId}`;
    }
  }

  const record: ArtifactRecord = {
    artifact_id: artifactId,
    task_id: params.task_id || null,
    tenant_id: tenantId,
    kind: params.kind,
    filename: safeName,
    content_type: params.content_type,
    byte_size: params.data.length,
    sha256: digest,
    storage_backend: backend,
    s3_bucket: s3Bucket,
    s3_key: storedS3Key,
    local_path: localPath,
    metadata: meta,
    created_at: createdAt,
  };

  getDb()
    .prepare(
      `INSERT INTO artifacts
        (artifact_id, task_id, tenant_id, kind, filename, content_type, byte_size, sha256, storage_backend, s3_bucket, s3_key, local_path, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      record.artifact_id,
      record.task_id,
      record.tenant_id,
      record.kind,
      record.filename,
      record.content_type,
      record.byte_size,
      record.sha256,
      record.storage_backend,
      record.s3_bucket,
      record.s3_key,
      record.local_path,
      JSON.stringify(record.metadata),
      record.created_at
    );

  if (isPostgresActive()) {
    getPostgresAdapter().upsertArtifact(record).catch(() => {});
  }

  return record;
}

function rowToArtifact(r: any): ArtifactRecord {
  return {
    artifact_id: r.artifact_id,
    task_id: r.task_id,
    tenant_id: r.tenant_id,
    kind: r.kind,
    filename: r.filename,
    content_type: r.content_type,
    byte_size: Number(r.byte_size),
    sha256: r.sha256,
    storage_backend: r.storage_backend,
    s3_bucket: r.s3_bucket,
    s3_key: r.s3_key,
    local_path: r.local_path,
    metadata: r.metadata_json ? JSON.parse(r.metadata_json) : {},
    created_at: r.created_at,
  };
}

export function getArtifactMetadata(artifactId: string, tenantId?: string): ArtifactRecord | null {
  const row = tenantId
    ? (getDb()
        .prepare('SELECT * FROM artifacts WHERE artifact_id = ? AND tenant_id = ? LIMIT 1')
        .get(artifactId, tenantId) as unknown as any)
    : (getDb()
        .prepare('SELECT * FROM artifacts WHERE artifact_id = ? LIMIT 1')
        .get(artifactId) as unknown as any);
  return row ? rowToArtifact(row) : null;
}

export function listArtifacts(options?: {
  tenant_id?: string;
  task_id?: string;
  limit?: number;
}): ArtifactRecord[] {
  const limit = Math.max(1, Math.min(200, options?.limit || 50));
  const db = getDb();
  const rows = options?.task_id
    ? (db
        .prepare(
          'SELECT * FROM artifacts WHERE task_id = ? AND (? IS NULL OR tenant_id = ?) ORDER BY created_at DESC LIMIT ?'
        )
        .all(options.task_id, options?.tenant_id || null, options?.tenant_id || null, limit) as unknown as any[])
    : (db
        .prepare(
          'SELECT * FROM artifacts WHERE (? IS NULL OR tenant_id = ?) ORDER BY created_at DESC LIMIT ?'
        )
        .all(options?.tenant_id || null, options?.tenant_id || null, limit) as unknown as any[]);

  return rows.map(rowToArtifact);
}

export async function downloadArtifactBuffer(
  artifactId: string,
  tenantId?: string
): Promise<{ record: ArtifactRecord; buffer: Buffer } | null> {
  const record = getArtifactMetadata(artifactId, tenantId);
  if (!record) return null;

  if (record.storage_backend === 's3' && record.s3_key && isS3Configured()) {
    const signed = buildSignedS3Request({ method: 'GET', key: record.s3_key });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const resp = await fetch(signed.url, {
        method: 'GET',
        headers: signed.headers,
        signal: controller.signal,
      });
      if (!resp.ok) {
        throw new Error(`S3 GET failed with HTTP ${resp.status}`);
      }
      const arr = await resp.arrayBuffer();
      return { record, buffer: Buffer.from(arr) };
    } finally {
      clearTimeout(timer);
    }
  }

  if (record.local_path?.startsWith('memory://')) {
    const mem = memoryArtifactBlobs.get(record.artifact_id);
    if (!mem) return null;
    return { record, buffer: mem };
  }

  if (record.local_path) {
    const baseDir = resolveLocalArtifactDir();
    if (!baseDir) return null;
    const resolvedPath = path.resolve(record.local_path);
    const normalizedBase = path.resolve(baseDir);
    if (!resolvedPath.startsWith(normalizedBase + path.sep)) {
      throw new Error('Artifact path is outside the allowed storage directory');
    }
    if (fs.existsSync(resolvedPath)) {
      return { record, buffer: fs.readFileSync(resolvedPath) };
    }
  }

  return null;
}

export function getS3Status() {
  const cfg = getS3Config();
  return {
    configured: isS3Configured(),
    bucket: cfg.bucket || null,
    region: cfg.region,
    endpoint: isS3Configured() ? cfg.endpoint : null,
    force_path_style: cfg.forcePathStyle,
    fallback_mode: 'local_filesystem_or_memory',
  };
}
