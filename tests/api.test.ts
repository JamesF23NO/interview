import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { setupTestDatabase, teardownTestDatabase } from './test-setup';
import { injectPrisma } from '../src/lib/prisma';
import { DepositService, BadRequestError } from '../src/services/deposit.service';
import { BetService, InsufficientBalanceError } from '../src/services/bet.service';
import { SettleService, InvalidStateError } from '../src/services/settle.service';
import { CancelService } from '../src/services/cancel.service';
import { ReconciliationService } from '../src/services/reconciliation.service';
import { IdempotencyConflictError } from '../src/lib/idempotency';

let testPrisma: PrismaClient;

beforeAll(async () => {
  testPrisma = await setupTestDatabase();
  // 注入测试数据库实例，后续所有 service 操作均使用此实例
  injectPrisma(testPrisma);
}, 30000);

afterAll(async () => {
  await teardownTestDatabase();
});

beforeEach(async () => {
  // 每个测试前清理幂等性记录、账本、订单
  await testPrisma.idempotencyRecord.deleteMany();
  await testPrisma.ledger.deleteMany();
  await testPrisma.bet.deleteMany();

  // 重置用户余额为初始值
  await testPrisma.user.update({ where: { id: 1 }, data: { balance: 1000.0 } });
  await testPrisma.user.update({ where: { id: 2 }, data: { balance: 500.0 } });
  await testPrisma.user.update({ where: { id: 3 }, data: { balance: 2000.0 } });
});

// ===========================================================================
// 测试 1: 充值成功后余额正确增加
// ===========================================================================
describe('TC1: 充值成功后余额正确增加', () => {
  it('充值 200 后余额应为 1200，并产生 DEPOSIT 账本记录', async () => {
    const result = await DepositService.deposit({
      userId: 1,
      amount: 200,
      idempotencyKey: 'deposit-tc1-key1',
    });

    expect(result.user.balance).toBe(1200.0);
    expect(result.depositAmount).toBe(200);

    // 验证数据库余额
    const user = await testPrisma.user.findUnique({ where: { id: 1 } });
    expect(user!.balance).toBe(1200.0);

    // 验证账本：1 条 DEPOSIT
    const ledgers = await testPrisma.ledger.findMany({
      where: { userId: 1, type: 'DEPOSIT' },
    });
    expect(ledgers).toHaveLength(1);
    expect(ledgers[0].amount).toBe(200);
  });
});

// ===========================================================================
// 测试 2: 充值幂等性验证（多次请求，一次生效）
// ===========================================================================
describe('TC2: 充值幂等性验证', () => {
  it('相同 Idempotency-Key 重复请求仅生效一次，余额不变', async () => {
    const key = 'idem-deposit-001';

    // 第一次请求
    const r1 = await DepositService.deposit({
      userId: 1, amount: 100, idempotencyKey: key,
    });
    expect(r1.user.balance).toBe(1100.0);

    // 第二次请求（相同 Key、相同参数）
    const r2 = await DepositService.deposit({
      userId: 1, amount: 100, idempotencyKey: key,
    });
    expect(r2.user.balance).toBe(1100.0);

    // 数据库余额仍为 1100
    const user = await testPrisma.user.findUnique({ where: { id: 1 } });
    expect(user!.balance).toBe(1100.0);

    // 账本仅 1 条 DEPOSIT
    const ledgers = await testPrisma.ledger.findMany({
      where: { userId: 1, type: 'DEPOSIT' },
    });
    expect(ledgers).toHaveLength(1);
  });

  it('相同 Key 但金额不一致 → 应返回 409 Conflict', async () => {
    const key = 'idem-deposit-conflict';

    await DepositService.deposit({
      userId: 1, amount: 50, idempotencyKey: key,
    });

    await expect(
      DepositService.deposit({
        userId: 1, amount: 999, idempotencyKey: key,
      }),
    ).rejects.toThrow(IdempotencyConflictError);
  });
});

// ===========================================================================
// 测试 3: 余额不足时，下注应当失败
// ===========================================================================
describe('TC3: 余额不足时下注失败', () => {
  it('下注金额超过余额应抛出 InsufficientBalanceError，且余额不变', async () => {
    // bob 初始余额 500
    await expect(
      BetService.placeBet({
        userId: 2,
        gameId: 'game-001',
        amount: 600,
        idempotencyKey: 'bet-insufficient-001',
      }),
    ).rejects.toThrow(InsufficientBalanceError);

    // 余额未被扣减
    const user = await testPrisma.user.findUnique({ where: { id: 2 } });
    expect(user!.balance).toBe(500.0);

    // 无 Bet 记录
    const bets = await testPrisma.bet.findMany({ where: { userId: 2 } });
    expect(bets).toHaveLength(0);
  });
});

// ===========================================================================
// 测试 4: 下注操作的幂等性验证
// ===========================================================================
describe('TC4: 下注操作幂等性验证', () => {
  it('相同 Idempotency-Key 的下注请求仅扣款一次', async () => {
    const key = 'idem-bet-001';

    // 第一次下注
    const r1 = await BetService.placeBet({
      userId: 1, gameId: 'game-001', amount: 100, idempotencyKey: key,
    });
    expect(r1.bet.status).toBe('PLACED');
    const balanceAfterFirst = r1.remainingBalance;

    // 第二次相同请求
    const r2 = await BetService.placeBet({
      userId: 1, gameId: 'game-001', amount: 100, idempotencyKey: key,
    });
    expect(r2.remainingBalance).toBe(balanceAfterFirst);

    // 仅 1 条 Bet 记录
    const bets = await testPrisma.bet.findMany({ where: { userId: 1 } });
    expect(bets).toHaveLength(1);

    // 仅 1 条 BET_DEBIT
    const ledgers = await testPrisma.ledger.findMany({
      where: { userId: 1, type: 'BET_DEBIT' },
    });
    expect(ledgers).toHaveLength(1);
  });
});

// ===========================================================================
// 测试 5: 结算为 WIN 时，余额正确增加
// ===========================================================================
describe('TC5: 结算为 WIN 时余额正确增加', () => {
  it('下注 100, WIN 结算 → 余额 = 1000 - 100 + 200 = 1100', async () => {
    // 先下注 100
    const betResult = await BetService.placeBet({
      userId: 1, gameId: 'game-001', amount: 100, idempotencyKey: 'settle-win-bet',
    });
    expect(betResult.remainingBalance).toBe(900.0);

    // 结算 WIN
    const settleResult = await SettleService.settle({
      betId: betResult.bet.id, result: 'WIN',
    });

    expect(settleResult.bet.status).toBe('SETTLED');
    expect(settleResult.bet.result).toBe('WIN');
    expect(settleResult.balanceChange).toBe(200.0);
    expect(settleResult.newBalance).toBe(1100.0);

    // 验证数据库
    const user = await testPrisma.user.findUnique({ where: { id: 1 } });
    expect(user!.balance).toBe(1100.0);

    // 账本 Sum: BET_DEBIT(-100) + BET_CREDIT(+200) = 100 (净增)
    const ledgerSum = await testPrisma.ledger.aggregate({
      where: { userId: 1 },
      _sum: { amount: true },
    });
    expect(ledgerSum._sum.amount).toBe(100.0);
  });
});

// ===========================================================================
// 测试 6: 已结算订单不允许重复结算
// ===========================================================================
describe('TC6: 已结算订单不允许重复结算', () => {
  it('重复结算 SETTLED 订单应抛出 InvalidStateError', async () => {
    // 下注 + 结算 WIN
    const betResult = await BetService.placeBet({
      userId: 1, gameId: 'game-002', amount: 50, idempotencyKey: 'settle-twice-bet',
    });
    await SettleService.settle({ betId: betResult.bet.id, result: 'WIN' });

    // 尝试再次结算
    await expect(
      SettleService.settle({ betId: betResult.bet.id, result: 'WIN' }),
    ).rejects.toThrow(InvalidStateError);

    // 余额不应再次变化：1000 - 50 + 100 = 1050
    const user = await testPrisma.user.findUnique({ where: { id: 1 } });
    expect(user!.balance).toBe(1050.0);

    // 仅 1 条 BET_CREDIT
    const credits = await testPrisma.ledger.findMany({
      where: { userId: 1, type: 'BET_CREDIT' },
    });
    expect(credits).toHaveLength(1);
  });

  it('LOSE 结算后也不允许重复结算', async () => {
    const betResult = await BetService.placeBet({
      userId: 1, gameId: 'game-003', amount: 50, idempotencyKey: 'settle-lose-bet',
    });
    await SettleService.settle({ betId: betResult.bet.id, result: 'LOSE' });

    await expect(
      SettleService.settle({ betId: betResult.bet.id, result: 'WIN' }),
    ).rejects.toThrow(InvalidStateError);
  });
});

// ===========================================================================
// 测试 7 (Bonus): 取消订单 + 对账一致性验证
// ===========================================================================
describe('TC7: 取消订单流程 & 对账一致性', () => {
  it('取消 PLACED 订单后余额恢复，对账无异常', async () => {
    const betResult = await BetService.placeBet({
      userId: 1, gameId: 'game-cancel', amount: 200, idempotencyKey: 'cancel-bet-001',
    });

    // 下注后余额: 800
    let user = await testPrisma.user.findUnique({ where: { id: 1 } });
    expect(user!.balance).toBe(800.0);

    // 取消
    const cancelResult = await CancelService.cancel(betResult.bet.id);
    expect(cancelResult.bet.status).toBe('CANCELLED');
    expect(cancelResult.refundAmount).toBe(200);
    expect(cancelResult.newBalance).toBe(1000.0);

    // 余额恢复
    user = await testPrisma.user.findUnique({ where: { id: 1 } });
    expect(user!.balance).toBe(1000.0);

    // 对账：无异常
    const report = await ReconciliationService.reconcile(1);
    expect(report.balanceMatch).toBe(true);
    expect(report.recordedBalance).toBe(1000.0);
    expect(report.computedBalance).toBe(1000.0);

    // 账本 Sum: BET_DEBIT(-200) + BET_REFUND(+200) = 0
    const ledgerSum = await testPrisma.ledger.aggregate({
      where: { userId: 1 },
      _sum: { amount: true },
    });
    expect(ledgerSum._sum.amount).toBe(0.0);
  });

  it('已取消的订单不能再取消', async () => {
    const betResult = await BetService.placeBet({
      userId: 1, gameId: 'game-c2', amount: 100, idempotencyKey: 'cancel-twice',
    });
    await CancelService.cancel(betResult.bet.id);

    await expect(
      CancelService.cancel(betResult.bet.id),
    ).rejects.toThrow(InvalidStateError);
  });
});
