# 后端设计文档

## 一、系统概述

本系统是一个简化版的 Polymarket 预测市场平台核心后端，重点实现了**账户余额管理**、**幂等性处理**、**状态机控制**及**账本对账机制**四个核心能力。

- **技术栈**：Node.js + TypeScript (Next.js App Router) + Prisma ORM + SQLite
- **架构风格**：分层架构（Controller → Service → Data）
- **核心原则**：追加式账本 (Append-Only Ledger)、数据库事务保证一致性

---

## 二、分层架构

```
 ┌─────────────────────────────────────────────┐
 │              HTTP Request                    │
 └──────────────────┬──────────────────────────┘
                    │
 ┌──────────────────▼──────────────────────────┐
 │   Controller 层 (src/app/api/)              │
 │   · 参数解析 & 校验                          │
 │   · 幂等性 Key 提取                          │
 │   · 统一错误响应封装                          │
 │   · 不含任何业务逻辑                          │
 └──────────────────┬──────────────────────────┘
                    │
 ┌──────────────────▼──────────────────────────┐
 │   Service 层 (src/services/)                │
 │   · 核心业务逻辑                              │
 │   · 状态机控制                                │
 │   · 事务编排（余额 + 账本原子更新）             │
 │   · 幂等性编排                                │
 └──────────────────┬──────────────────────────┘
                    │
 ┌──────────────────▼──────────────────────────┐
 │   Lib 层 (src/lib/)                         │
 │   · Prisma 客户端 (支持测试注入)              │
 │   · 幂等性工具 (checkIdempotency)             │
 │   · 通用 API 辅助                            │
 └──────────────────┬──────────────────────────┘
                    │
 ┌──────────────────▼──────────────────────────┐
 │   Data 层 (Prisma ORM)                      │
 │   ┌──────────┐ ┌──────┐ ┌──────────────────┐│
 │   │  User    │ │ Bet  │ │     Ledger       ││
 │   │          │ │      │ │  (Append-Only)   ││
 │   └──────────┘ └──────┘ └──────────────────┘│
 │   ┌──────────────────┐                      │
 │   │ IdempotencyRecord│                      │
 │   └──────────────────┘                      │
 └─────────────────────────────────────────────┘
```

**职责分离原则**：Controller 层只负责 HTTP 层面的参数提取和响应构建，所有业务规则（余额校验、状态流转、账本写入）均封装在 Service 层。Lib 层提供可复用的基础设施能力。

---

## 三、数据库设计

### 3.1 ER 图

```
┌──────────────────┐       ┌──────────────────┐
│       User       │       │       Bet        │
├──────────────────┤       ├──────────────────┤
│ id        int PK │──┐    │ id        int PK │
│ username  string │  │    │ userId    int FK │──┐
│ balance   float  │  │    │ gameId    string │  │
│ createdAt date   │  │    │ amount    float  │  │
└──────────────────┘  │    │ status    string │  │
        │             │    │ result    string?│  │
        │             │    │ createdAt date   │  │
        │             │    │ updatedAt date   │  │
        │             │    └──────────────────┘  │
        │             │                          │
        ▼             │                          │
┌──────────────────┐  │                          │
│     Ledger       │  │                          │
├──────────────────┤  │                          │
│ id        int PK │  │                          │
│ userId    int FK │──┤                          │
│ type      string │  │                          │
│ amount    float  │  │                          │
│ betId     int FK?│──┼──────────────────────────┘
│ idemKey   string?│  │
│ createdAt date   │  │
└──────────────────┘  │
                      │
┌──────────────────────▼─────────────┐
│        IdempotencyRecord           │
├────────────────────────────────────┤
│ id        int PK                   │
│ key       string UNIQUE            │
│ response  string (JSON)            │
│ createdAt date                     │
└────────────────────────────────────┘
```

### 3.2 表结构说明

#### User 表

| 列名 | 类型 | 约束 | 说明 |
|------|------|------|------|
| id | int | PK, AUTOINCREMENT | 用户 ID |
| username | string | UNIQUE | 用户名 |
| balance | float | DEFAULT 0 | 当前余额（与账本 SUM 一致） |
| createdAt | datetime | DEFAULT now() | 创建时间 |

#### Bet 表

| 列名 | 类型 | 约束 | 说明 |
|------|------|------|------|
| id | int | PK, AUTOINCREMENT | 订单 ID |
| userId | int | FK → User.id | 用户 ID |
| gameId | string | - | 预测事件 ID |
| amount | float | - | 下注金额 |
| status | string | DEFAULT 'PLACED' | PLACED \| SETTLED \| CANCELLED |
| result | string? | NULLABLE | WIN \| LOSE（结算时填写） |
| createdAt | datetime | DEFAULT now() | 创建时间 |
| updatedAt | datetime | @updatedAt | 最后更新时间 |

**索引**：`@@index([userId])`、`@@index([status])`

#### Ledger 表（追加式账本，核心设计）

| 列名 | 类型 | 约束 | 说明 |
|------|------|------|------|
| id | int | PK, AUTOINCREMENT | 账本条目 ID |
| userId | int | FK → User.id | 用户 ID |
| type | string | - | DEPOSIT \| BET_DEBIT \| BET_CREDIT \| BET_REFUND |
| amount | float | - | 金额（正数=入账，负数=出账） |
| betId | int? | FK → Bet.id, NULLABLE | 关联订单 ID |
| idempotencyKey | string? | NULLABLE | 幂等 Key |
| createdAt | datetime | DEFAULT now() | 创建时间 |

**核心原则**：
- **只追加，不修改，不删除**。任何历史记录一旦写入便不可变更。
- **禁止在业务代码中直接操作 `User.balance`**。余额变动必须通过追加 Ledger 记录来表达。
- **余额一致性保证**：`User.balance` 必须始终等于 `SUM(Ledger.amount) WHERE userId = ?`。

#### IdempotencyRecord 表

| 列名 | 类型 | 约束 | 说明 |
|------|------|------|------|
| id | int | PK, AUTOINCREMENT | 记录 ID |
| key | string | UNIQUE | 幂等 Key |
| response | string | - | 原始响应 JSON（含请求参数签名和响应体） |
| createdAt | datetime | DEFAULT now() | 创建时间 |

---

## 四、核心模块设计

### 4.1 幂等性机制

**设计目标**：相同 `Idempotency-Key` 的请求只生效一次，防止因网络重试导致的重复充值/重复下注。

**实现流程**：

```
请求到达 (Header: Idempotency-Key: "key-123")
        │
        ▼
┌───────────────────┐
│ 查询 Idempotency  │
│ Record WHERE key  │
└───────┬───────────┘
        │
    ┌───┴───┐
    │ 存在？│
    └───┬───┘
        │
   ┌────┴────┐
   │ YES     │ NO → 正常执行业务逻辑 → 记录响应到 IdempotencyRecord
   │         │
   ▼         │
┌──────────────────────┐
│ 比较请求参数签名       │
│ (userId + amount 等)  │
└──────┬───────────────┘
       │
   ┌───┴───┐
   │一致？  │
   └───┬───┘
       │
  ┌────┴────┐
  │ YES     │ NO → 返回 409 Conflict
  │         │      "Key already used with different parameters"
  ▼
返回缓存响应 (原状态码 + 原响应体)
```

**参数签名计算**：将请求的业务参数序列化为 JSON 字符串，存储于 `IdempotencyRecord.response` 的 `_requestParams` 字段中。后续请求将当前参数签名与存储签名做字符串比较。

**边界处理**：
- 首次请求：执行业务逻辑 → 成功后记录幂等性 → 返回结果
- 重复请求（参数一致）：直接返回缓存响应，不执行任何业务逻辑
- 重复请求（参数不一致）：返回 `409 Conflict`
- 首次请求但业务失败（如余额不足）：不记录幂等性，允许客户端修正参数后重试

### 4.2 状态机设计

**状态枚举**：`PLACED`、`SETTLED`、`CANCELLED`

**状态流转图**：

```
                   ┌──────────┐
                   │  PLACED  │  (初始态)
                   └────┬─────┘
                        │
              ┌─────────┴─────────┐
              │                   │
              ▼                   ▼
        ┌──────────┐       ┌────────────┐
        │ SETTLED  │       │ CANCELLED   │
        │ (终态)    │       │ (终态)       │
        └──────────┘       └────────────┘
          不可再变更           不可再变更
```

**实现规则**：

| 当前状态 | 目标状态 | 允许？ | 触发操作 |
|----------|----------|--------|----------|
| PLACED | SETTLED | ✅ | WIN: 写入 BET_CREDIT 账本 + 增加余额<br/>LOSE: 仅标记状态 |
| PLACED | CANCELLED | ✅ | 写入 BET_REFUND 账本 + 退还余额 |
| SETTLED | 任何 | ❌ | 抛出 InvalidStateError (409) |
| CANCELLED | 任何 | ❌ | 抛出 InvalidStateError (409) |
| PLACED | PLACED | ❌ | 幂等返回（幂等 Key 拦截） |

**Service 层状态校验**：每次状态变更前，在数据库事务内检查 `bet.status !== 'PLACED'`，确保状态机严格执行。

### 4.3 账本模型 (Ledger Model)

**四种账本类型**：

| 类型 | 触发场景 | 金额符号 | 说明 |
|------|---------|---------|------|
| `DEPOSIT` | 用户充值成功 | +amount | 如充值 500 → +500 |
| `BET_DEBIT` | 下注扣费 | -amount | 如下注 100 → -100 |
| `BET_CREDIT` | 结算获胜 (WIN) 发奖 | +amount×2 | 原路返还本金 + 等额盈利 |
| `BET_REFUND` | 订单取消退款 | +amount | 退还原始下注金额 |

**净余额计算示意**：

```
余额 = SUM(所有 Ledger.amount)
     = DEPOSIT(500) + BET_DEBIT(-100) + BET_CREDIT(200) + BET_REFUND(0)
     = 600
```

**一致性保证**：

1. **原子更新**：余额变更与账本追加在同一个 `prisma.$transaction()` 中完成。
2. **余额不可直接修改**：所有 Service 代码中，`User.balance` 的修改仅通过 `prisma.user.update({ data: { balance: { increment: X } } })` 与对应的 Ledger 记录同步发生，绝不出现只改余额不写账本、或只写账本不改余额的情况。
3. **对账校验**：通过 `ReconciliationService` 比较 `User.balance` 与 `SUM(Ledger.amount)`，不一致即报告异常。

### 4.4 事务处理策略

所有涉及「余额变动 + 账本写入」的操作均包裹在 Prisma Transaction 中：

```
prisma.$transaction(async (tx) => {
  // 1. 读取当前状态（用户余额 / 订单状态）
  // 2. 业务校验（余额充足 / 状态合法）
  // 3. 追加 Ledger 记录
  // 4. 更新 User.balance 或 Bet.status
  // → 所有操作成功提交 或 全部回滚
});
```

**为什么用事务**：
- 防止「账本已写但余额未更新」导致的数据不一致
- 防止「余额已扣但 Bet 未创建」导致的金额丢失
- 在并发场景下，SQLite 的 SERIALIZABLE 隔离级别 + 事务确保串行化执行

---

## 五、服务模块详述

### 5.1 DepositService（充值）

```
deposit(userId, amount, idempotencyKey)
    │
    ├─ 校验 amount > 0
    ├─ 幂等性检查 (checkIdempotency)
    ├─ $transaction
    │   ├─ 查找 User (不存在 → 404)
    │   ├─ 创建 Ledger (type=DEPOSIT, amount=+amount)
    │   └─ User.balance += amount
    ├─ 记录幂等性 (recordIdempotency)
    └─ 返回 { user, depositAmount }
```

### 5.2 BetService（下注）

```
placeBet(userId, gameId, amount, idempotencyKey)
    │
    ├─ 校验 amount > 0
    ├─ 幂等性检查
    ├─ $transaction
    │   ├─ 查找 User (不存在 → 404)
    │   ├─ 校验 balance >= amount (不足 → 400 InsufficientBalanceError)
    │   ├─ 创建 Bet (status=PLACED)
    │   ├─ 创建 Ledger (type=BET_DEBIT, amount=-amount)
    │   └─ User.balance -= amount
    ├─ 记录幂等性
    └─ 返回 { bet, remainingBalance }
```

### 5.3 SettleService（结算）

```
settle(betId, result)   // result = WIN | LOSE
    │
    ├─ 校验 result 合法
    ├─ $transaction
    │   ├─ 查找 Bet
    │   ├─ 校验 status == PLACED (否则 → 409 InvalidStateError)
    │   ├─ if WIN:
    │   │   ├─ 创建 Ledger (type=BET_CREDIT, amount=+amount×2)
    │   │   └─ User.balance += amount×2
    │   ├─ Update Bet: status=SETTLED, result=WIN|LOSE
    │   └─ 读取最新余额
    └─ 返回 { bet, balanceChange, newBalance }
```

### 5.4 CancelService（取消）

```
cancel(betId)
    │
    ├─ $transaction
    │   ├─ 查找 Bet
    │   ├─ 校验 status == PLACED (否则 → 409 InvalidStateError)
    │   ├─ 创建 Ledger (type=BET_REFUND, amount=+amount)
    │   ├─ User.balance += amount
    │   ├─ Update Bet: status=CANCELLED
    │   └─ 读取最新余额
    └─ 返回 { bet, refundAmount, newBalance }
```

### 5.5 ReconciliationService（对账）

```
reconcile(userId)
    │
    ├─ 查找 User
    ├─ 计算 recordedBalance = User.balance
    ├─ 计算 computedBalance = SUM(Ledger.amount)
    ├─ 统计各状态订单数 (total / placed / settled / cancelled / win / lose)
    ├─ 异常检测:
    │   ├─ balance mismatch: recordedBalance ≠ computedBalance
    │   ├─ 遍历所有 Bet:
    │   │   ├─ 缺少 BET_DEBIT → 报告异常
    │   │   ├─ BET_CREDIT 重复 (>1) → 报告异常
    │   │   ├─ CANCELLED 但无 BET_REFUND → 报告异常
    │   │   └─ SETTLED+WIN 但无 BET_CREDIT → 报告异常
    │   └─ 检查孤立 Ledger (betId 指向不存在的 Bet)
    └─ 返回对账报告
```

---

## 六、API 设计规范

### 6.1 通用格式

**请求 Header**：
- `Content-Type: application/json`
- `Idempotency-Key: <unique-string>`（充值、下注接口必需）

**成功响应**：
```json
{ "success": true, "data": { ... } }
```

**错误响应**：
```json
{ "success": false, "error": "error message" }
```

### 6.2 接口一览

| 方法 | 路径 | 说明 | 幂等 |
|------|------|------|------|
| POST | `/api/users/:id/deposit` | 用户充值 | ✅ |
| POST | `/api/bets` | 下注 | ✅ |
| POST | `/api/bets/:id/settle` | 结算订单 | - |
| POST | `/api/bets/:id/cancel` | 取消订单 | - |
| GET | `/api/admin/reconcile?userId=` | 对账检查 | - |

### 6.3 HTTP 状态码规范

| 状态码 | 含义 | 触发场景 |
|--------|------|----------|
| 200 | 成功 | 正常响应 |
| 400 | 请求参数错误 | amount ≤ 0、缺少必填字段、余额不足 |
| 404 | 资源不存在 | 用户/订单 ID 不存在 |
| 409 | 冲突 | 幂等 Key 参数不一致、重复结算/取消 |
| 500 | 服务器内部错误 | 未捕获异常 |

---

## 七、错误处理机制

**自定义错误类**：

| 错误类 | statusCode | 说明 |
|--------|-----------|------|
| `BadRequestError` | 400 | 参数校验失败 |
| `NotFoundError` | 404 | 资源不存在 |
| `InsufficientBalanceError` | 400 | 余额不足 |
| `InvalidStateError` | 409 | 状态机冲突 |
| `IdempotencyConflictError` | 409 | 幂等 Key 参数不一致 |

**统一错误处理**：Controller 层 `catch` 块统一调用 `handleError()`，通过 `instanceof` 和 `statusCode` 属性自动映射 HTTP 状态码。
