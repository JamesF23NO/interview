import { prisma } from '@/lib/prisma';
import {
  checkIdempotency,
  recordIdempotency,
  IdempotencyConflictError,
} from '@/lib/idempotency';

export interface DepositParams {
  userId: number;
  amount: number;
  idempotencyKey: string;
}

export interface DepositResult {
  user: {
    id: number;
    username: string;
    balance: number;
  };
  depositAmount: number;
}

export class DepositService {
  /**
   * 用户充值。
   *
   * 幂等性：相同 Idempotency-Key 仅生效一次；
   * 若 Key 已用但金额不同 → 409 Conflict。
   */
  static async deposit(params: DepositParams): Promise<DepositResult> {
    const { userId, amount, idempotencyKey } = params;

    // 校验金额合法性
    if (amount <= 0) {
      throw new BadRequestError('Deposit amount must be greater than 0');
    }

    // 幂等性检查
    const idempotentResponse = await checkIdempotency(idempotencyKey, {
      operation: 'deposit',
      userId,
      amount,
    });

    if (idempotentResponse) {
      return idempotentResponse.body as DepositResult;
    }

    // 核心业务：事务内完成 账本写入 + 余额更新
    const result = await prisma.$transaction(async (tx) => {
      // 查找用户
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user) {
        throw new NotFoundError(`User with id ${userId} not found`);
      }

      // 新增充值账本记录（追加式）
      await tx.ledger.create({
        data: {
          userId,
          type: 'DEPOSIT',
          amount: amount,
          idempotencyKey,
        },
      });

      // 更新用户余额
      const updatedUser = await tx.user.update({
        where: { id: userId },
        data: { balance: { increment: amount } },
        select: { id: true, username: true, balance: true },
      });

      return { user: updatedUser, depositAmount: amount };
    });

    // 记录幂等性响应
    await recordIdempotency(idempotencyKey, {
      operation: 'deposit',
      userId,
      amount,
    }, 200, result);

    return result;
  }
}

export class BadRequestError extends Error {
  public readonly statusCode = 400;
  constructor(message: string) { super(message); this.name = 'BadRequestError'; }
}

export class NotFoundError extends Error {
  public readonly statusCode = 404;
  constructor(message: string) { super(message); this.name = 'NotFoundError'; }
}
