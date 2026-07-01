import { PrismaClient } from '@prisma/client';
import { execSync } from 'child_process';
import path from 'path';
import fs from 'fs';

const TEST_DB_PATH = path.join(__dirname, '..', 'prisma', 'test.db');

let prisma: PrismaClient;

/**
 * 初始化测试数据库：
 * 1. 删除旧测试数据库文件
 * 2. 运行 prisma db push 生成表结构
 * 3. 创建 PrismaClient 并写入种子数据
 */
export async function setupTestDatabase(): Promise<PrismaClient> {
  // 删除旧测试数据库
  if (fs.existsSync(TEST_DB_PATH)) {
    fs.unlinkSync(TEST_DB_PATH);
  }
  const journalPath = TEST_DB_PATH + '-journal';
  if (fs.existsSync(journalPath)) {
    fs.unlinkSync(journalPath);
  }

  // 通过环境变量覆盖数据库 URL，指向测试库
  process.env.DATABASE_URL = `file:${TEST_DB_PATH}`;

  // Push schema to test database
  execSync('npx prisma db push --accept-data-loss', {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: `file:${TEST_DB_PATH}` },
    stdio: 'pipe',
  });

  // 创建 Prisma 客户端
  prisma = new PrismaClient({
    datasources: {
      db: { url: `file:${TEST_DB_PATH}` },
    },
  });

  // 写入种子数据
  await prisma.user.createMany({
    data: [
      { id: 1, username: 'alice', balance: 1000.0 },
      { id: 2, username: 'bob', balance: 500.0 },
      { id: 3, username: 'charlie', balance: 2000.0 },
    ],
    skipDuplicates: true,
  });

  return prisma;
}

/**
 * 获取测试用 Prisma 客户端
 */
export function getTestPrisma(): PrismaClient {
  if (!prisma) {
    throw new Error('Test database not initialized. Call setupTestDatabase() first.');
  }
  return prisma;
}

/**
 * 清理测试数据库
 */
export async function teardownTestDatabase(): Promise<void> {
  if (prisma) {
    await prisma.$disconnect();
  }
  if (fs.existsSync(TEST_DB_PATH)) {
    fs.unlinkSync(TEST_DB_PATH);
  }
  const journalPath = TEST_DB_PATH + '-journal';
  if (fs.existsSync(journalPath)) {
    fs.unlinkSync(journalPath);
  }
}
