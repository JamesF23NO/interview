import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  // 预置静态用户数据
  const users = [
    { id: 1, username: 'alice',   balance: 1000.00 },
    { id: 2, username: 'bob',     balance: 500.00 },
    { id: 3, username: 'charlie', balance: 2000.00 },
  ];

  for (const user of users) {
    await prisma.user.upsert({
      where: { id: user.id },
      update: {},
      create: {
        id: user.id,
        username: user.username,
        balance: user.balance,
      },
    });
  }

  console.log('Seed data created successfully');
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
