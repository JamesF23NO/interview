import { NextResponse } from 'next/server';
import { IdempotencyConflictError } from './idempotency';

/**
 * 从请求中提取 Idempotency-Key Header。
 */
export function getIdempotencyKey(request: Request): string | null {
  return request.headers.get('Idempotency-Key');
}

/**
 * 统一包装成功响应。
 */
export function successResponse(data: unknown, status = 200) {
  return NextResponse.json({ success: true, data }, { status });
}

/**
 * 统一错误处理 —— 将已知业务错误映射为对应 HTTP 状态码。
 */
export function handleError(error: unknown) {
  if (error instanceof IdempotencyConflictError) {
    return NextResponse.json(
      { success: false, error: error.message },
      { status: 409 },
    );
  }

  if (
    error instanceof Error &&
    'statusCode' in error &&
    typeof (error as any).statusCode === 'number'
  ) {
    const code = (error as any).statusCode as number;
    return NextResponse.json(
      { success: false, error: error.message },
      { status: code },
    );
  }

  console.error('Unhandled error:', error);
  return NextResponse.json(
    { success: false, error: 'Internal server error' },
    { status: 500 },
  );
}
