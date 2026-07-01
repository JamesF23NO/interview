import { PrismaClient } from '@prisma/client';

let _prismaInstance: PrismaClient | null = null;

/**
 * 创建 PrismaClient 实例。
 * 若设置了 DATABASE_URL 环境变量，则使用指定的数据库；
 * 否则使用 schema.prisma 中的默认连接。
 */
function createPrisma(): PrismaClient {
  const dbUrl = process.env.DATABASE_URL;
  if (dbUrl) {
    return new PrismaClient({
      datasources: { db: { url: dbUrl } },
    });
  }
  return new PrismaClient();
}

function getPrismaInstance(): PrismaClient {
  if (!_prismaInstance) {
    _prismaInstance = createPrisma();
  }
  return _prismaInstance;
}

/**
 * 测试专用：注入测试数据库实例。
 * 调用后，后续所有 prisma 操作将使用传入的实例。
 */
export function injectPrisma(instance: PrismaClient): void {
  _prismaInstance = instance;
}

/**
 * 测试专用：重置 Prisma 实例（断开连接并清空）。
 */
export async function resetPrisma(): Promise<void> {
  if (_prismaInstance) {
    await _prismaInstance.$disconnect();
    _prismaInstance = null;
  }
}

/**
 * 全局 Prisma 客户端代理。
 * 所有对 prisma 的访问都会懒加载并委托给实际实例，
 * 支持测试环境下动态注入。
 */
export const prisma = new Proxy<PrismaClient>({} as PrismaClient, {
  get(_target, prop: string | symbol) {
    const instance = getPrismaInstance();
    const value = (instance as Record<string | symbol, unknown>)[prop];
    // 若属性是函数，需 bind 到真实实例以保证 this 指向正确
    if (typeof value === 'function') {
      return (value as Function).bind(instance);
    }
    return value;
  },
  set(_target, prop: string | symbol, value: unknown) {
    const instance = getPrismaInstance();
    (instance as Record<string | symbol, unknown>)[prop] = value;
    return true;
  },
});
