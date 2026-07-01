# 🎯 Forecast Platform

简化版 Polymarket 预测市场平台核心逻辑实现。

## 技术栈

- **后端**: Node.js + TypeScript (Next.js App Router)
- **前端**: Next.js 14 (React 18)
- **数据库**: SQLite + Prisma ORM
- **测试**: Vitest
- **部署**: Vercel (可选)

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 初始化数据库

```bash
# 生成 Prisma Client + 推送 Schema + 写入种子数据
npm run db:generate
npm run db:push
npm run db:seed
```

或一步到位：
```bash
npx prisma generate && npx prisma db push && npx tsx prisma/seed.ts
```

### 3. 启动开发服务器

```bash
npm run dev
```

访问 [http://localhost:3000](http://localhost:3000) 查看 API 文档首页。

### 4. 运行测试

```bash
npm test
```

测试用例覆盖（7 个核心场景）：
1. ✅ 充值成功后余额正确增加
2. ✅ 充值幂等性验证（多次请求，一次生效 + 参数不一致 409）
3. ✅ 余额不足时下注失败
4. ✅ 下注操作幂等性验证
5. ✅ 结算为 WIN 时余额正确增加
6. ✅ 已结算订单不允许重复结算
7. ✅ 取消订单流程 & 对账一致性验证

---

## API 文档

### 通用约定

- 所有成功响应格式：`{ "success": true, "data": {...} }`
- 所有错误响应格式：`{ "success": false, "error": "message" }`

---

### 1. 用户充值

```
POST /api/users/:id/deposit
Headers: Idempotency-Key: <string>
Body:   { "amount": number }
```

**幂等性规则**：
- 相同 `Idempotency-Key` 仅生效一次
- 若 Key 相同但 `amount` 不同 → `409 Conflict`

**示例**：
```bash
curl -X POST http://localhost:3000/api/users/1/deposit \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: deposit-001" \
  -d '{"amount": 200}'
```

**成功响应**：
```json
{
  "success": true,
  "data": {
    "user": { "id": 1, "username": "alice", "balance": 1200 },
    "depositAmount": 200
  }
}
```

---

### 2. 下注

```
POST /api/bets
Headers: Idempotency-Key: <string>
Body:   { "userId": number, "gameId": string, "amount": number }
```

**约束**：余额不足时报错，严禁负余额。

**示例**：
```bash
curl -X POST http://localhost:3000/api/bets \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: bet-001" \
  -d '{"userId": 1, "gameId": "election-2024", "amount": 100}'
```

**成功响应**：
```json
{
  "success": true,
  "data": {
    "bet": { "id": 1, "userId": 1, "gameId": "election-2024", "amount": 100, "status": "PLACED", "createdAt": "..." },
    "remainingBalance": 1100
  }
}
```

---

### 3. 结算订单

```
POST /api/bets/:id/settle
Body: { "result": "WIN" | "LOSE" }
```

**状态机规则**：
```
PLACED ──→ SETTLED (终态，不可再变更)
PLACED ──→ CANCELLED (终态，不可再变更)
```

**结算逻辑**：
- **WIN**：返还本金 + 盈利 = `bet.amount * 2`
- **LOSE**：无余额返还，仅标记状态

**示例**：
```bash
curl -X POST http://localhost:3000/api/bets/1/settle \
  -H "Content-Type: application/json" \
  -d '{"result": "WIN"}'
```

---

### 4. 取消订单

```
POST /api/bets/:id/cancel
```

仅允许在 `PLACED` 状态下执行，执行退款并将状态置为 `CANCELLED`。

**示例**：
```bash
curl -X POST http://localhost:3000/api/bets/1/cancel
```

---

### 5. 管理员对账

```
GET /api/admin/reconcile?userId=<id>
```

返回对账报告，包含：
- 数据库记录余额 vs 账本推导余额
- 各状态订单统计
- 异常发现（余额不一致 / 缺少扣款 / 重复结算 / 退款缺失等）

**示例**：
```bash
curl http://localhost:3000/api/admin/reconcile?userId=1
```

**响应示例**：
```json
{
  "success": true,
  "data": {
    "userId": 1,
    "recordedBalance": 1000,
    "computedBalance": 1000,
    "balanceMatch": true,
    "betStatistics": {
      "total": 2,
      "placed": 0,
      "settled": 1,
      "cancelled": 1,
      "winCount": 1,
      "loseCount": 0
    },
    "anomalies": ["No anomalies detected"]
  }
}
```

---

## 预置用户

| ID | Username | 初始余额 |
|----|----------|---------|
| 1  | alice    | ¥1,000 |
| 2  | bob      | ¥500   |
| 3  | charlie  | ¥2,000 |

---

## 架构设计

### 分层架构

```
src/
├── app/api/           # Controller 层 - 路由处理（仅解析参数、调用 Service）
│   ├── users/[id]/deposit/
│   ├── bets/
│   ├── bets/[id]/settle/
│   ├── bets/[id]/cancel/
│   └── admin/reconcile/
├── services/          # Service 层 - 核心业务逻辑
│   ├── deposit.service.ts
│   ├── bet.service.ts
│   ├── settle.service.ts
│   ├── cancel.service.ts
│   └── reconciliation.service.ts
└── lib/               # 基础设施
    ├── prisma.ts      # Prisma 客户端（支持测试注入）
    ├── idempotency.ts # 幂等性处理
    └── api-helpers.ts # 通用 API 工具
```

### 核心设计原则

1. **追加式账本 (Append-Only Ledger)**：所有余额变动通过 `Ledger` 表追加记录，禁止直接修改历史记录。`User.balance` 始终与 `SUM(Ledger.amount)` 保持一致。

2. **数据库事务**：余额变更 + 账本写入在同一 Prisma Transaction 中完成，保证一致性。

3. **幂等性**：通过 `IdempotencyRecord` 表实现，首次请求缓存响应，后续相同 Key 直接返回缓存；参数不一致则返回 409。

4. **状态机**：`PLACED → SETTLED | CANCELLED`，终态不可再变更。

### 账本类型

| 类型 | 触发场景 | 金额符号 |
|------|---------|---------|
| `DEPOSIT` | 用户充值 | + |
| `BET_DEBIT` | 下注扣费 | − |
| `BET_CREDIT` | 结算获胜 (WIN) 发奖 | + (amount × 2) |
| `BET_REFUND` | 订单取消退款 | + |
