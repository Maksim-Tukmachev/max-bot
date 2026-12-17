import { PrismaClient } from '@prisma/client';

const BRANCHES = ['Воровского', '50 лет ВЛКСМ', 'Строитель'];
const DEPARTMENTS = ['Хозяйственный отдел', 'Сисадмины / IT', 'АХЧ', 'Административный отдел', 'Другие подразделения'];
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
    const departments = await prisma.department.findMany();
    const departmentByName = new Map(departments.map((d) => [d.name, d.id]));
    const categoryDepartment: Record<string, string> = {
      'IT и оргтехника': 'Сисадмины / IT',
      'Ремонт помещений': 'АХЧ',
      'Сантехника и электрика': 'АХЧ',
      'Хозяйственное обеспечение': 'Хозяйственный отдел',
      'Административный вопрос': 'Административный отдел',
      'Другое': 'Другие подразделения',
    };
    for (const [index, name] of CATEGORIES.entries()) {
      const departmentId = departmentByName.get(categoryDepartment[name] ?? 'Другие подразделения');
      if (!departmentId) throw new Error(`department for category ${name} not found`);
      await prisma.ticketCategory.upsert({ where: { name }, create: { name, sortOrder: index, departmentId }, update: { departmentId } });
    }
    const branches = await prisma.branch.findMany();
    for (const department of departments) {
      for (const branch of branches) {
        await prisma.departmentBranch.upsert({
          where: { departmentId_branchId: { departmentId: department.id, branchId: branch.id } },
          create: { departmentId: department.id, branchId: branch.id },
          update: { isActive: true },
        });
      }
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
