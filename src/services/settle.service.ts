import { prisma } from '@/lib/prisma';
import { NotFoundError, BadRequestError } from './deposit.service';

export type SettleResult = 'WIN' | 'LOSE';

export interface SettleParams {
  betId: number;
  result: SettleResult;
}

export interface SettleResultData {
  bet: {
    id: number;
    userId: number;
    gameId: string;
    amount: number;
    status: string;
    result: string;
  };
  balanceChange: number;
  newBalance: number;
}

export class SettleService {
  /**
   * 结算订单。
   *
   * 状态机规则：仅 PLACED → SETTLED（终态），不可重复结算。
   * WIN:  原路返还本金 + 盈利（amount * 2 = 本金 + 盈利）
   * LOSE: 无余额返还，仅标记为 SETTLED。
   */
  static async settle(params: SettleParams): Promise<SettleResultData> {
    const { betId, result } = params;

    if (result !== 'WIN' && result !== 'LOSE') {
      throw new BadRequestError('Result must be WIN or LOSE');
    }

    return await prisma.$transaction(async (tx) => {
      const bet = await tx.bet.findUnique({ where: { id: betId } });
      if (!bet) {
        throw new NotFoundError(`Bet with id ${betId} not found`);
      }

      // 状态机校验：仅 PLACED 可结算
      if (bet.status !== 'PLACED') {
        throw new InvalidStateError(
          `Bet ${betId} is in "${bet.status}" state, cannot settle. Only PLACED bets can be settled.`,
        );
      }

      let balanceChange = 0;

      if (result === 'WIN') {
        // WIN: 返还本金 + 盈利 = bet.amount * 2
        const payout = bet.amount * 2;
        balanceChange = payout;

        // 追加账本：结算发奖
        await tx.ledger.create({
          data: {
            userId: bet.userId,
            type: 'BET_CREDIT',
            amount: payout,
            betId: bet.id,
          },
        });

        // 增加余额
        await tx.user.update({
          where: { id: bet.userId },
          data: { balance: { increment: payout } },
        });
      }
      // LOSE: 无需账本和余额变动，仅标记状态

      // 更新 Bet 为终态
      const updatedBet = await tx.bet.update({
        where: { id: betId },
        data: {
          status: 'SETTLED',
          result,
        },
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
          result: updatedBet.result!,
        },
        balanceChange,
        newBalance: user.balance,
      };
    });
  }
}

export class InvalidStateError extends Error {
  public readonly statusCode = 409;
  constructor(message: string) { super(message); this.name = 'InvalidStateError'; }
}
