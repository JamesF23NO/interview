import { NextRequest } from 'next/server';
import { DepositService, BadRequestError } from '@/services/deposit.service';
import { getIdempotencyKey, successResponse, handleError } from '@/lib/api-helpers';

/**
 * POST /api/users/:id/deposit
 * 用户充值接口 —— 支持幂等性（Header: Idempotency-Key）
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const userId = parseInt(params.id, 10);
    if (isNaN(userId)) {
      return handleError(new BadRequestError('Invalid user id'));
    }

    const idempotencyKey = getIdempotencyKey(request);
    if (!idempotencyKey) {
      return handleError(new BadRequestError('Idempotency-Key header is required'));
    }

    const body = await request.json();
    const { amount } = body;

    if (typeof amount !== 'number' || amount <= 0) {
      return handleError(new BadRequestError('amount must be a positive number'));
    }

    const result = await DepositService.deposit({
      userId,
      amount,
      idempotencyKey,
    });

    return successResponse(result);
  } catch (error) {
    return handleError(error);
  }
}
