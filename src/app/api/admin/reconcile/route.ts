import { NextRequest } from 'next/server';
import { ReconciliationService } from '@/services/reconciliation.service';
import { successResponse, handleError } from '@/lib/api-helpers';
import { BadRequestError } from '@/services/deposit.service';

/**
 * GET /api/admin/reconcile?userId=...
 * 管理员对账接口 —— 检查账务一致性
 */
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userIdStr = searchParams.get('userId');

    if (!userIdStr) {
      return handleError(new BadRequestError('userId query parameter is required'));
    }

    const userId = parseInt(userIdStr, 10);
    if (isNaN(userId)) {
      return handleError(new BadRequestError('userId must be an integer'));
    }

    const report = await ReconciliationService.reconcile(userId);
    return successResponse(report);
  } catch (error) {
    return handleError(error);
  }
}
