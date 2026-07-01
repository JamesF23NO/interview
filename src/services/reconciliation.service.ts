import { prisma } from '@/lib/prisma';
import { NotFoundError } from './deposit.service';

export interface ReconciliationReport {
  userId: number;
  /** 数据库中记录的当前余额 */
  recordedBalance: number;
  /** 由账本记录推导出的计算余额 */
  computedBalance: number;
  /** 余额一致性 */
  balanceMatch: boolean;
  /** 各状态订单统计 */
  betStatistics: {
    total: number;
    placed: number;
    settled: number;
    cancelled: number;
    winCount: number;
    loseCount: number;
  };
  /** 异常发现列表 */
  anomalies: string[];
}

export class ReconciliationService {
  /**
   * 对账检查 —— 验证账务一致性。
   *
   * 检查项：
   * 1. 数据库余额 vs 账本加总余额
   * 2. 各状态订单统计
   * 3. 缺少扣款记录 / 重复结算 / 退款缺失等异常
   */
  static async reconcile(userId: number): Promise<ReconciliationReport> {
    // 先验证用户存在
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, balance: true },
    });
    if (!user) {
      throw new NotFoundError(`User with id ${userId} not found`);
    }

    const recordedBalance = user.balance;

    // 1. 从账本推导余额（所有 Ledger 记录的 SUM）
    const ledgerAgg = await prisma.ledger.aggregate({
      where: { userId },
      _sum: { amount: true },
    });
    const computedBalance = ledgerAgg._sum.amount ?? 0;

    const balanceMatch = Math.abs(recordedBalance - computedBalance) < 0.001;

    // 2. 各状态订单统计
    const [totalCount, placedCount, settledCount, cancelledCount, winCount, loseCount] =
      await Promise.all([
        prisma.bet.count({ where: { userId } }),
        prisma.bet.count({ where: { userId, status: 'PLACED' } }),
        prisma.bet.count({ where: { userId, status: 'SETTLED' } }),
        prisma.bet.count({ where: { userId, status: 'CANCELLED' } }),
        prisma.bet.count({ where: { userId, status: 'SETTLED', result: 'WIN' } }),
        prisma.bet.count({ where: { userId, status: 'SETTLED', result: 'LOSE' } }),
      ]);

    const betStatistics = {
      total: totalCount,
      placed: placedCount,
      settled: settledCount,
      cancelled: cancelledCount,
      winCount,
      loseCount,
    };

    // 3. 异常检测
    const anomalies: string[] = [];

    // 3a. 余额不一致
    if (!balanceMatch) {
      anomalies.push(
        `Balance mismatch: DB=${recordedBalance}, LedgerSum=${computedBalance}, Diff=${(recordedBalance - computedBalance).toFixed(2)}`,
      );
    }

    // 3b. 获取所有订单及其关联的账本记录，做深度检查
    const bets = await prisma.bet.findMany({
      where: { userId },
      include: {
        ledgers: {
          select: { type: true, amount: true, id: true },
        },
      },
    });

    for (const bet of bets) {
      const ledgerTypes = bet.ledgers.map((l) => l.type);

      // 检查是否缺少 BET_DEBIT（PLACED / SETTLED / CANCELLED 的订单都应该有扣款记录）
      if (!ledgerTypes.includes('BET_DEBIT')) {
        anomalies.push(
          `Bet #${bet.id} (${bet.status}): Missing BET_DEBIT ledger record (amount=${bet.amount})`,
        );
      }

      // 检查重复结算（BET_CREDIT 记录数 > 1）
      const creditCount = ledgerTypes.filter((t) => t === 'BET_CREDIT').length;
      if (creditCount > 1) {
        anomalies.push(
          `Bet #${bet.id}: Duplicate settlement detected (${creditCount} BET_CREDIT records)`,
        );
      }

      // CANCELLED 订单必须有退款记录
      if (bet.status === 'CANCELLED' && !ledgerTypes.includes('BET_REFUND')) {
        anomalies.push(
          `Bet #${bet.id} (CANCELLED): Missing BET_REFUND ledger record (amount=${bet.amount})`,
        );
      }

      // WIN 订单必须有 BET_CREDIT
      if (bet.status === 'SETTLED' && bet.result === 'WIN' && creditCount === 0) {
        anomalies.push(
          `Bet #${bet.id} (WIN): Missing BET_CREDIT ledger record (expected payout=${bet.amount * 2})`,
        );
      }
    }

    // 3c. 检查是否存在孤立账本记录（betId 引用不存在的 Bet）
    const orphanLedgers = await prisma.ledger.findMany({
      where: {
        userId,
        betId: { not: null },
      },
      select: { id: true, betId: true, type: true },
    });

    for (const ledger of orphanLedgers) {
      if (ledger.betId) {
        const bet = bets.find((b) => b.id === ledger.betId);
        if (!bet) {
          anomalies.push(
            `Ledger #${ledger.id}: References non-existent Bet #${ledger.betId} (type=${ledger.type})`,
          );
        }
      }
    }

    return {
      userId,
      recordedBalance,
      computedBalance,
      balanceMatch,
      betStatistics,
      anomalies: anomalies.length > 0 ? anomalies : ['No anomalies detected'],
    };
  }
}
