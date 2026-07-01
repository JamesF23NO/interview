import { NextRequest } from 'next/server';
import { CancelService } from '@/services/cancel.service';
import { successResponse, handleError } from '@/lib/api-helpers';
import { BadRequestError } from '@/services/deposit.service';

/**
 * POST /api/bets/:id/cancel
 * 取消接口 —— 仅 PLACED 状态可取消，退款回余额
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: { id: string } },
) {
  try {
    const betId = parseInt(params.id, 10);
    if (isNaN(betId)) {
      return handleError(new BadRequestError('Invalid bet id'));
    }

    const cancelResult = await CancelService.cancel(betId);
    return successResponse(cancelResult);
  } catch (error) {
    return handleError(error);
  }
}
