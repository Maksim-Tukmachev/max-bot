import { PrismaClient } from '@prisma/client';

const BRANCHES = ['Воровского', '50 лет ВЛКСМ', 'Строитель'];
const DEPARTMENTS = ['Хозяйственный отдел', 'Сисадмины / IT', 'Ремонтники', 'Административный отдел', 'Другие подразделения'];
const CATEGORIES = ['IT и оргтехника', 'Ремонт помещений', 'Сантехника и электрика', 'Хозяйственное обеспечение', 'Административный вопрос', 'Другое'];

async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    for (const [index, name] of BRANCHES.entries()) {
      await prisma.branch.upsert({
        where: { name },
        create: { name, sortOrder: index },
        update: {},
      });
    }
    for (const [index, name] of DEPARTMENTS.entries()) {
      await prisma.department.upsert({ where: { name }, create: { name, sortOrder: index }, update: {} });
    }
    for (const [index, name] of CATEGORIES.entries()) {
      await prisma.ticketCategory.upsert({ where: { name }, create: { name, sortOrder: index }, update: {} });
    }
    console.log(JSON.stringify({ level: 'info', msg: 'seed complete', branches: BRANCHES.length, departments: DEPARTMENTS.length, categories: CATEGORIES.length }));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
