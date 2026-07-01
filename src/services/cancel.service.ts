import { prisma } from '@/lib/prisma';
import { NotFoundError } from './deposit.service';
import { InvalidStateError } from './settle.service';

export interface CancelResult {
  bet: {
    id: number;
    userId: number;
    gameId: string;
    amount: number;
    status: string;
  };
  refundAmount: number;
  newBalance: number;
}

export class CancelService {
  /**
   * 取消订单。
   *
   * 规则：仅允许在 PLACED 状态下取消，
   * 执行退款并将状态置为 CANCELLED（终态）。
   */
  static async cancel(betId: number): Promise<CancelResult> {
    return await prisma.$transaction(async (tx) => {
      const bet = await tx.bet.findUnique({ where: { id: betId } });
      if (!bet) {
        throw new NotFoundError(`Bet with id ${betId} not found`);
      }

      // 状态机校验：仅 PLACED 可取消
      if (bet.status !== 'PLACED') {
        throw new InvalidStateError(
          `Bet ${betId} is in "${bet.status}" state, cannot cancel. Only PLACED bets can be cancelled.`,
        );
      }

      // 追加账本：退款
      await tx.ledger.create({
        data: {
          userId: bet.userId,
          type: 'BET_REFUND',
          amount: bet.amount,
          betId: bet.id,
        },
      });

      // 退还余额
      await tx.user.update({
        where: { id: bet.userId },
        data: { balance: { increment: bet.amount } },
      });

      // 更新 Bet 为终态
      const updatedBet = await tx.bet.update({
        where: { id: betId },
        data: { status: 'CANCELLED' },
      });

      // 获取最新余额
      const user = await tx.user.findUniqueOrThrow({
        where: { id: bet.userId },
        select: { balance: true },
      });

      return {
        bet: {
          id: updatedBet.id,
          userId: updatedBet.userId,
          gameId: updatedBet.gameId,
          amount: updatedBet.amount,
          status: updatedBet.status,
        },
        refundAmount: bet.amount,
        newBalance: user.balance,
      };
    });
  }
}
