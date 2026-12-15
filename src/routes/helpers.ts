import { Request } from 'express';

export function tenantIdOf(req: Request): string {
  return req.auth?.tenant_id || 'default';
}
