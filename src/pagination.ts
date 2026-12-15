import type { Request, Response } from 'express';

export interface CursorPayload {
  offset: number;
  sort_key?: string;
  id?: string;
}

export interface PaginatedResult<T> {
  items: T[];
  next_cursor: string | null;
  prev_cursor: string | null;
  has_more: boolean;
  limit: number;
  total_count: number;
}

export interface ParsedPaginationQuery {
  limit: number;
  cursor: string | null;
  decoded: CursorPayload | null;
  isExplicitPagination: boolean;
}

export function encodeCursor(payload: CursorPayload): string {
  const normalized: CursorPayload = {
    offset: Math.max(0, Math.floor(payload.offset || 0)),
    ...(payload.sort_key ? { sort_key: payload.sort_key } : {}),
    ...(payload.id ? { id: payload.id } : {}),
  };
  return Buffer.from(JSON.stringify(normalized), 'utf-8').toString('base64url');
}

export function decodeCursor(cursor?: string | null): CursorPayload | null {
  if (!cursor || typeof cursor !== 'string') return null;
  const trimmed = cursor.trim();
  if (!trimmed || trimmed.length > 512) return null;
  try {
    const raw = Buffer.from(trimmed, 'base64url').toString('utf-8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const offset = Number(parsed.offset);
    if (!Number.isFinite(offset) || offset < 0) return null;
    return {
      offset: Math.floor(offset),
      sort_key: typeof parsed.sort_key === 'string' ? parsed.sort_key : undefined,
      id: typeof parsed.id === 'string' ? parsed.id : undefined,
    };
  } catch {
    return null;
  }
}

export function parsePaginationQuery(
  req: Request,
  defaultLimit: number = 50,
  maxLimit: number = 200
): ParsedPaginationQuery {
  const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : defaultLimit;
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(1, Math.floor(rawLimit)), maxLimit)
    : defaultLimit;

  const rawCursor = typeof req.query.cursor === 'string' && req.query.cursor.trim()
    ? req.query.cursor.trim()
    : null;
  const decoded = decodeCursor(rawCursor);

  const rawPaginated = String(req.query.paginated || '').toLowerCase();
  const isExplicitPagination = Boolean(
    rawCursor !== null || rawPaginated === 'true' || rawPaginated === '1'
  );

  return {
    limit,
    cursor: rawCursor,
    decoded,
    isExplicitPagination,
  };
}

export function paginateArray<T>(
  allItems: T[],
  opts: { limit: number; cursor?: string | null },
  getSortKey?: (item: T) => string,
  getId?: (item: T) => string
): PaginatedResult<T> {
  const totalCount = allItems.length;
  const safeLimit = Math.max(1, Math.min(500, Math.floor(opts.limit || 50)));
  const decoded = decodeCursor(opts.cursor);

  let startIndex = 0;
  if (decoded) {
    if (decoded.id && getId) {
      const idx = allItems.findIndex((item) => getId(item) === decoded.id);
      if (idx >= 0) {
        startIndex = idx + 1;
      } else {
        startIndex = Math.min(decoded.offset, totalCount);
      }
    } else {
      startIndex = Math.min(decoded.offset, totalCount);
    }
  }

  const slice = allItems.slice(startIndex, startIndex + safeLimit);
  const nextOffset = startIndex + slice.length;
  const hasMore = nextOffset < totalCount;

  const lastItem = slice[slice.length - 1];
  const nextCursor = hasMore
    ? encodeCursor({
        offset: nextOffset,
        sort_key: lastItem && getSortKey ? getSortKey(lastItem) : undefined,
        id: lastItem && getId ? getId(lastItem) : undefined,
      })
    : null;

  const prevCursor =
    startIndex > 0
      ? encodeCursor({
          offset: Math.max(0, startIndex - safeLimit),
        })
      : null;

  return {
    items: slice,
    next_cursor: nextCursor,
    prev_cursor: prevCursor,
    has_more: hasMore,
    limit: safeLimit,
    total_count: totalCount,
  };
}

export function applyPaginationResponse<T>(
  res: Response,
  req: Request,
  allItems: T[],
  defaultLimit: number = 50,
  getSortKey?: (item: T) => string,
  getId?: (item: T) => string
): T[] | PaginatedResult<T> {
  const parsed = parsePaginationQuery(req, defaultLimit, 200);
  if (parsed.cursor && !parsed.decoded) {
    res.setHeader('X-Cursor-Invalid', 'true');
  }
  const paged = paginateArray(
    allItems,
    { limit: parsed.limit, cursor: parsed.cursor },
    getSortKey,
    getId
  );

  res.setHeader('X-Total-Count', String(paged.total_count));
  res.setHeader('X-Has-More', paged.has_more ? 'true' : 'false');
  if (paged.next_cursor) {
    res.setHeader('X-Next-Cursor', paged.next_cursor);
  }

  if (parsed.isExplicitPagination) {
    return paged;
  }
  return paged.items;
}
