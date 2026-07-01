import { NextRequest } from 'next/server';
import { BetService } from '@/services/bet.service';
import { getIdempotencyKey, successResponse, handleError } from '@/lib/api-helpers';
import { BadRequestError } from '@/services/deposit.service';

/**
 * POST /api/bets
 * 下注接口 —— 支持幂等性（Header: Idempotency-Key）
 */
export async function POST(request: NextRequest) {
  try {
    const idempotencyKey = getIdempotencyKey(request);
    if (!idempotencyKey) {
      return handleError(
        new BadRequestError('Idempotency-Key header is required'),
      );
    }

    const body = await request.json();
    const { userId, gameId, amount } = body;

    if (typeof userId !== 'number' || !Number.isInteger(userId)) {
      return handleError(new BadRequestError('userId must be an integer'));
    }
    if (typeof gameId !== 'string' || !gameId.trim()) {
      return handleError(new BadRequestError('gameId must be a non-empty string'));
    }
    if (typeof amount !== 'number' || amount <= 0) {
      return handleError(new BadRequestError('amount must be a positive number'));
    }

    const result = await BetService.placeBet({
      userId,
      gameId,
      amount,
      idempotencyKey,
    });

    return successResponse(result);
  } catch (error) {
    return handleError(error);
  }
}
