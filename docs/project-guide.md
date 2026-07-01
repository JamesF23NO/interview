# 项目说明 & 使用指南

## 一、项目简介

**Forecast Platform** 是一个简化版 Polymarket 预测市场平台的核心实现，专注于后端账户余额管理、幂等性处理、状态机控制及账本对账机制。

### 核心特性

- 🔐 **幂等性保证**：充值、下注接口支持 `Idempotency-Key`，网络重试不会产生重复扣款
- 🤖 **状态机控制**：订单状态 `PLACED → SETTLED / CANCELLED`，终态不可逆转
- 📒 **追加式账本**：所有余额变动以不可篡改的 Ledger 记录永续保存
- 🔍 **对账机制**：Admin API 可校验账本总额与余额的一致性，自动发现异常
- 🧪 **自动化测试**：7 个核心测试用例覆盖所有关键路径

### 预置用户

| ID | 用户名 | 初始余额 |
|----|--------|---------|
| 1 | alice | ¥1,000.00 |
| 2 | bob | ¥500.00 |
| 3 | charlie | ¥2,000.00 |

---

## 二、环境要求

| 工具 | 最低版本 |
|------|----------|
| Node.js | 18.x |
| npm | 9.x |

---

## 三、快速开始

### 3.1 克隆 & 安装

```bash
# 进入项目目录
cd Interview

# 安装依赖
npm install
```

### 3.2 初始化数据库

```bash
# ① 生成 Prisma Client（TypeScript 类型）
npx prisma generate

# ② 推送 Schema 到 SQLite 数据库（自动创建 prisma/dev.db）
npx prisma db push

# ③ 写入种子数据（3 个预置用户）
npx tsx prisma/seed.ts
```

> **提示**：以上三步可合并为一条命令：
> ```bash
> npx prisma generate && npx prisma db push && npx tsx prisma/seed.ts
> ```

### 3.3 启动开发服务器

```bash
npm run dev
```

访问 [http://localhost:3000](http://localhost:3000)，将看到 API 端点文档首页。

### 3.4 运行测试

```bash
npm test
```

预期输出：
```
✓ TC1: 充值成功后余额正确增加
✓ TC2: 充值幂等性验证
✓ TC3: 余额不足时下注失败
✓ TC4: 下注操作幂等性验证
✓ TC5: 结算为 WIN 时余额正确增加
✓ TC6: 已结算订单不允许重复结算
✓ TC7: 取消订单流程 & 对账一致性

Tests  7 passed (7)
```

---

## 四、API 使用指南

### 4.1 用户充值

向 alice (userId=1) 充值 200 元：

```bash
curl -X POST http://localhost:3000/api/users/1/deposit \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: my-deposit-001" \
  -d '{"amount": 200}'
```

**响应**：
```json
{
  "success": true,
  "data": {
    "user": { "id": 1, "username": "alice", "balance": 1200 },
    "depositAmount": 200
  }
}
```

**验证幂等性** — 再次发送相同请求（相同 Header），余额不变：
```bash
# 再次执行相同命令，返回完全一致的响应，余额仍为 1200
curl -X POST http://localhost:3000/api/users/1/deposit \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: my-deposit-001" \
  -d '{"amount": 200}'
```

**验证冲突检测** — 相同 Key 但不同金额 → 409：
```bash
curl -X POST http://localhost:3000/api/users/1/deposit \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: my-deposit-001" \
  -d '{"amount": 999}'
# → 409 Conflict: Idempotency-Key "my-deposit-001" already used with different parameters
```

---

### 4.2 下注

alice 对 "election-2024" 事件下注 100 元：

```bash
curl -X POST http://localhost:3000/api/bets \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: bet-election-001" \
  -d '{"userId": 1, "gameId": "election-2024", "amount": 100}'
```

**响应**：
```json
{
  "success": true,
  "data": {
    "bet": {
      "id": 1,
      "userId": 1,
      "gameId": "election-2024",
      "amount": 100,
      "status": "PLACED",
      "createdAt": "2025-01-01T00:00:00.000Z"
    },
    "remainingBalance": 1100
  }
}
```

**余额不足场景** — bob 余额 500，尝试下注 600：
```bash
curl -X POST http://localhost:3000/api/bets \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: bet-fail-001" \
  -d '{"userId": 2, "gameId": "game-x", "amount": 600}'
# → 400: Insufficient balance. Current: 500, Required: 600
```

---

### 4.3 结算订单

将 Bet #1 结算为 WIN（获胜）：

```bash
curl -X POST http://localhost:3000/api/bets/1/settle \
  -H "Content-Type: application/json" \
  -d '{"result": "WIN"}'
```

**响应**：
```json
{
  "success": true,
  "data": {
    "bet": { "id": 1, "userId": 1, "gameId": "election-2024", "amount": 100, "status": "SETTLED", "result": "WIN" },
    "balanceChange": 200,
    "newBalance": 1300
  }
}
```

**余额计算**：初始 1200 − 下注 100 + 奖金 200 = 1300 ✅

结算为 LOSE：
```bash
curl -X POST http://localhost:3000/api/bets/2/settle \
  -H "Content-Type: application/json" \
  -d '{"result": "LOSE"}'
```

> LOSE 结算无余额变动，仅标记状态。

**重复结算拦截**：
```bash
# 再次对已 SETTLED 的订单发起结算
curl -X POST http://localhost:3000/api/bets/1/settle \
  -H "Content-Type: application/json" \
  -d '{"result": "WIN"}'
# → 409: Bet 1 is in "SETTLED" state, cannot settle
```

---

### 4.4 取消订单

取消未结算的 Bet #3：

```bash
curl -X POST http://localhost:3000/api/bets/3/cancel
```

**响应**：
```json
{
  "success": true,
  "data": {
    "bet": { "id": 3, "userId": 1, "gameId": "...", "amount": 100, "status": "CANCELLED" },
    "refundAmount": 100,
    "newBalance": 1300
  }
}
```

---

### 4.5 管理员对账

检查 alice 的账务健康状态：

```bash
curl "http://localhost:3000/api/admin/reconcile?userId=1"
```

**响应**：
```json
{
  "success": true,
  "data": {
    "userId": 1,
    "recordedBalance": 1000,
    "computedBalance": 1000,
    "balanceMatch": true,
    "betStatistics": {
      "total": 3,
      "placed": 0,
      "settled": 2,
      "cancelled": 1,
      "winCount": 1,
      "loseCount": 1
    },
    "anomalies": ["No anomalies detected"]
  }
}
```

> 若存在异常（余额不一致、缺少扣款记录、重复结算等），`anomalies` 数组会列出详细问题。

---

## 五、完整业务流程演示

以下是一个完整的业务流程，可直接复制执行：

```bash
BASE="http://localhost:3000"

# 1. alice 充值 500
curl -s -X POST "$BASE/api/users/1/deposit" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: flow-001" \
  -d '{"amount":500}' | jq .

# 2. alice 下注 200 到 "world-cup-final"
curl -s -X POST "$BASE/api/bets" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: flow-002" \
  -d '{"userId":1,"gameId":"world-cup-final","amount":200}' | jq .

# 3. 结算为 WIN (假设下注返回 bet.id=1)
curl -s -X POST "$BASE/api/bets/1/settle" \
  -H "Content-Type: application/json" \
  -d '{"result":"WIN"}' | jq .

# 4. 对账检查
curl -s "$BASE/api/admin/reconcile?userId=1" | jq .

# 最终 alice 余额应为: 1000 + 500 - 200 + 400 = 1700
```

---

## 六、项目结构

```
Interview/
├── docs/                              # 文档
│   ├── backend-design.md              # 后端设计文档
│   └── project-guide.md               # 本文件
├── prisma/
│   ├── schema.prisma                  # 数据库 Schema（4 张表）
│   └── seed.ts                        # 种子数据脚本
├── src/
│   ├── lib/                           # 基础设施
│   │   ├── prisma.ts                  # Prisma 客户端（Proxy + 测试注入）
│   │   ├── idempotency.ts             # 幂等性处理
│   │   └── api-helpers.ts             # API 辅助工具
│   ├── services/                      # 业务逻辑层
│   │   ├── deposit.service.ts         # 充值服务
│   │   ├── bet.service.ts             # 下注服务
│   │   ├── settle.service.ts          # 结算服务
│   │   ├── cancel.service.ts          # 取消服务
│   │   └── reconciliation.service.ts  # 对账服务
│   └── app/
│       ├── api/                       # API 路由（Controller 层）
│       │   ├── users/[id]/deposit/
│       │   ├── bets/                  # + [id]/settle, [id]/cancel
│       │   └── admin/reconcile/
│       ├── layout.tsx
│       └── page.tsx                   # 首页
├── tests/
│   ├── test-setup.ts                  # 测试数据库初始化
│   └── api.test.ts                    # 7 个自动化测试用例
├── .env                               # 环境变量
├── package.json
├── tsconfig.json
└── README.md
```

---

## 七、部署 (Vercel)

### 7.1 准备工作

1. 确保代码已推送到 GitHub 仓库
2. 注册 [Vercel](https://vercel.com) 账号并关联 GitHub

### 7.2 部署步骤

```bash
# Vercel 不支持 SQLite 持久化（Serverless 无状态），
# 推荐使用 Turso (SQLite 边缘数据库) 或 PlanetScale (MySQL)

# 1. 安装 Vercel CLI
npm i -g vercel

# 2. 登录
vercel login

# 3. 部署
vercel --prod
```

> ⚠️ **注意**：Vercel 的 Serverless 环境不支持本地 SQLite 文件持久化。如需上线，建议：
> - 使用 [Turso](https://turso.tech)（兼容 SQLite 的云数据库）
> - 或迁移至 PostgreSQL / MySQL + Prisma 适配器

---

## 八、常用命令速查

| 命令 | 说明 |
|------|------|
| `npm install` | 安装依赖 |
| `npm run dev` | 启动开发服务器 (localhost:3000) |
| `npm run build` | 构建生产版本 |
| `npm test` | 运行自动化测试 |
| `npm run test:watch` | 以 watch 模式运行测试 |
| `npx prisma generate` | 生成 Prisma Client |
| `npx prisma db push` | 同步 Schema 到数据库 |
| `npx prisma studio` | 打开 Prisma 数据管理界面 |
| `npx tsx prisma/seed.ts` | 执行种子数据脚本 |
| `npx prisma db push --force-reset && npx tsx prisma/seed.ts` | 重置数据库并重新播种 |

---

## 九、常见问题

### Q1: 测试报错 "Cannot find module '@prisma/client'"

运行 `npx prisma generate` 生成 Prisma Client 后再执行测试。

### Q2: 测试报错 "SQLITE_BUSY" 或数据库锁定

确保不要同时运行 `npm run dev` 和 `npm test`，两者竞争同一个数据库文件。测试使用独立的 `prisma/test.db`。

### Q3: 如何查看数据库内容？

```bash
npx prisma studio
```
浏览器中打开 Prisma Studio，可图形化浏览 User、Bet、Ledger、IdempotencyRecord 表。

### Q4: 如何重置所有数据？

```bash
# 删除数据库文件重新初始化
rm -f prisma/dev.db prisma/dev.db-journal
npx prisma db push
npx tsx prisma/seed.ts
```

### Q5: 幂等性 Key 如何生成？

推荐客户端使用 `UUID v4` 作为幂等 Key：
```javascript
// 前端示例
const idempotencyKey = crypto.randomUUID();
```

### Q6: 账本和余额不一致怎么办？

调用对账 API 查看异常详情：
```bash
curl "http://localhost:3000/api/admin/reconcile?userId=1"
```
`anomalies` 字段会列出所有不一致项。正常运行时不应出现异常。
