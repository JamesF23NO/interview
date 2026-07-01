import { NextRequest } from 'next/server';
import { SettleService } from '@/services/settle.service';
import { successResponse, handleError } from '@/lib/api-helpers';
import { BadRequestError } from '@/services/deposit.service';

/**
 * POST /api/bets/:id/settle
 * 结算接口 —— 将 PLACED 订单结算为 WIN 或 LOSE
 */
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const betId = parseInt(params.id, 10);
    if (isNaN(betId)) {
      return handleError(new BadRequestError('Invalid bet id'));
    }

    const body = await request.json();
    const { result } = body;

    if (result !== 'WIN' && result !== 'LOSE') {
      return handleError(new BadRequestError('result must be "WIN" or "LOSE"'));
    }

    const settleResult = await SettleService.settle({ betId, result });
    return successResponse(settleResult);
  } catch (error) {
    return handleError(error);
  }
}
