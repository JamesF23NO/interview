import { prisma } from '@/lib/prisma';
import {
  checkIdempotency,
  recordIdempotency,
} from '@/lib/idempotency';
import { BadRequestError, NotFoundError } from './deposit.service';

export interface BetParams {
  userId: number;
  gameId: string;
  amount: number;
  idempotencyKey: string;
}

export interface BetResult {
  bet: {
    id: number;
    userId: number;
    gameId: string;
    amount: number;
    status: string;
    createdAt: Date;
  };
  remainingBalance: number;
}

export class BetService {
  /**
   * 用户下注。
   *
   * 严禁负余额：余额不足时直接报错。
   * 幂等性支持。
   */
  static async placeBet(params: BetParams): Promise<BetResult> {
    const { userId, gameId, amount, idempotencyKey } = params;

    // 校验金额合法性
    if (amount <= 0) {
      throw new BadRequestError('Bet amount must be greater than 0');
    }

    // 幂等性检查
    const idempotentResponse = await checkIdempotency(idempotencyKey, {
      operation: 'bet',
      userId,
      gameId,
      amount,
    });

    if (idempotentResponse) {
      return idempotentResponse.body as BetResult;
    }

    // 事务内：扣减余额 + 创建 Bet + 写账本
    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user) {
        throw new NotFoundError(`User with id ${userId} not found`);
      }

      // 严禁负余额
      if (user.balance < amount) {
        throw new InsufficientBalanceError(
          `Insufficient balance. Current: ${user.balance}, Required: ${amount}`,
        );
      }

      // 创建 Bet 记录（状态: PLACED）
      const bet = await tx.bet.create({
        data: {
          userId,
          gameId,
          amount,
          status: 'PLACED',
        },
      });

      // 追加账本：下注扣费
      await tx.ledger.create({
        data: {
          userId,
          type: 'BET_DEBIT',
          amount: -amount, // 负数表示扣费
          betId: bet.id,
          idempotencyKey,
        },
      });

      // 扣减余额
      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: { balance: { decrement: amount } },
        select: { balance: true },
      });

      return {
        bet: {
          id: bet.id,
          userId: bet.userId,
          gameId: bet.gameId,
          amount: bet.amount,
          status: bet.status,
          createdAt: bet.createdAt,
        },
        remainingBalance: updatedUser.balance,
      };
    });

    // 记录幂等性
    await recordIdempotency(idempotencyKey, {
      operation: 'bet',
      userId,
      gameId,
      amount,
    }, 200, result);

    return result;
  }
}

export class InsufficientBalanceError extends Error {
  public readonly statusCode = 400;
  constructor(message: string) { super(message); this.name = 'InsufficientBalanceError'; }
}
