import { prisma } from './prisma';

/**
 * 幂等性响应缓存结构
 */
export interface IdempotentResponse {
  status: number;
  body: unknown;
}

/**
 * 检查幂等性 Key 是否已存在。
 *
 * - 若 Key 未使用过 → 返回 null（放行）
 * - 若 Key 已使用且请求参数一致 → 返回缓存响应
 * - 若 Key 已使用但请求参数不一致 → 抛出 409
 */
export async function checkIdempotency(
  key: string,
  requestParams: Record<string, unknown>,
): Promise<IdempotentResponse | null> {
  const existing = await prisma.idempotencyRecord.findUnique({
    where: { key },
  });

  if (!existing) {
    return null; // 首次请求，放行
  }

  // Key 已存在，比较请求参数
  const storedParams = JSON.parse(existing.response);
  const currentSignature = JSON.stringify(requestParams);
  const storedSignature = JSON.stringify(storedParams._requestParams ?? {});

  if (currentSignature !== storedSignature) {
    // 参数不一致 → 409 Conflict
    throw new IdempotencyConflictError(
      `Idempotency-Key "${key}" already used with different parameters`,
    );
  }

  // 参数一致，返回缓存响应
  return {
    status: storedParams._status ?? 200,
    body: storedParams._body ?? storedParams,
  };
}

/**
 * 记录幂等性响应，供后续重复请求直接返回。
 */
export async function recordIdempotency(
  key: string,
  requestParams: Record<string, unknown>,
  status: number,
  body: unknown,
): Promise<void> {
  await prisma.idempotencyRecord.create({
    data: {
      key,
      response: JSON.stringify({
        _requestParams: requestParams,
        _status: status,
        _body: body,
      }),
    },
  });
}

/**
 * 幂等性冲突错误（409）
 */
export class IdempotencyConflictError extends Error {
  public readonly statusCode = 409;

  constructor(message: string) {
    super(message);
    this.name = 'IdempotencyConflictError';
  }
}
