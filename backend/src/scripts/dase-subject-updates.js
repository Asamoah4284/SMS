/**
 * DASE subject updates (Dec 2026):
 *  1. Remove "Mosaic" and "RME" subjects.
 *  2. Add KG 1 & KG 2 subjects: Numeracy, Our World Our People, Literacy, Creative Arts, Handwriting.
 *  3. Rename "Test 1" class assessments to "Class Score".
 *
 * Dry run (default — prints what would change, changes nothing):
 *   node src/scripts/dase-subject-updates.js
 * Apply:
 *   node src/scripts/dase-subject-updates.js --apply
 * Also delete Mosaic/RME assessments + results if any exist (otherwise those subjects are skipped):
 *   node src/scripts/dase-subject-updates.js --apply --force
 */

require('dotenv').config();
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');

const REMOVE_PATTERNS = [/^mos(a|ia|ai)ic$/i, /^r\.?\s*m\.?\s*e\.?$/i, /^religious\s*(and|&)\s*moral\s*education$/i];

const KG_LEVELS = ['KG_1', 'KG_2'];
const KG_SUBJECTS = [
  { name: 'Numeracy', code: 'NUM', aliases: [] },
  { name: 'Our World Our People', code: 'OWOP', aliases: ['OWOP', 'Our World and Our People', 'Our World, Our People'] },
  { name: 'Literacy', code: 'LIT', aliases: [] },
  { name: 'Creative Arts', code: 'ART', aliases: ['Creative Art', 'Creative Acts', 'Creative Arts & Design', 'Creative Arts and Design'] },
  { name: 'Handwriting', code: 'HW', aliases: ['Hand Writing'] },
];

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const log = (...a) => console.log(APPLY ? '' : '[dry-run]', ...a);

async function removeSubjects(allSubjects) {
  const targets = allSubjects.filter((s) => REMOVE_PATTERNS.some((re) => re.test(s.name.trim())));
  if (targets.length === 0) { log('No Mosaic/RME subjects found.'); return; }

  for (const s of targets) {
    const [links, timetables, assessments, results, materials, exams] = await Promise.all([
      prisma.subjectTeacher.count({ where: { subjectId: s.id } }),
      prisma.timetable.count({ where: { subjectId: s.id } }),
      prisma.assessment.count({ where: { subjectId: s.id } }),
      prisma.result.count({ where: { subjectId: s.id } }),
      prisma.digitalMaterial.count({ where: { subjectId: s.id } }),
      prisma.onlineExam.count({ where: { subjectId: s.id } }),
    ]);
    log(`Remove "${s.name}": ${links} class link(s), ${timetables} timetable slot(s), ${assessments} assessment(s), ${results} result(s), ${materials} material(s), ${exams} online exam(s)`);

    if ((assessments || results || exams) && !FORCE) {
      log(`  ⚠ "${s.name}" has assessments/results/online exams — skipped. Re-run with --force to delete them too.`);
      continue;
    }
    if (!APPLY) continue;

    await prisma.$transaction(async (tx) => {
      const aIds = (await tx.assessment.findMany({ where: { subjectId: s.id }, select: { id: true } })).map((a) => a.id);
      if (aIds.length) {
        await tx.termResultComponent.deleteMany({ where: { assessmentId: { in: aIds } } });
        await tx.assessmentScore.deleteMany({ where: { assessmentId: { in: aIds } } });
        await tx.assessment.deleteMany({ where: { id: { in: aIds } } });
      }
      await tx.result.deleteMany({ where: { subjectId: s.id } });
      const examIds = (await tx.onlineExam.findMany({ where: { subjectId: s.id }, select: { id: true } })).map((e) => e.id);
      for (const id of examIds) await tx.onlineExam.delete({ where: { id } });
      await tx.digitalMaterial.deleteMany({ where: { subjectId: s.id } });
      await tx.timetable.deleteMany({ where: { subjectId: s.id } });
      await tx.subjectTeacher.deleteMany({ where: { subjectId: s.id } });
      await tx.subject.delete({ where: { id: s.id } });
    }, { timeout: 60_000 });
    console.log(`  ✓ Removed "${s.name}"`);
  }
}

async function addKgSubjects(allSubjects) {
  const kgClasses = await prisma.class.findMany({
    where: { level: { in: KG_LEVELS } },
    include: { classTeacher: { include: { user: { select: { firstName: true, lastName: true } } } } },
    orderBy: { classNumber: 'asc' },
  });
  if (kgClasses.length === 0) { console.log('⚠ No KG 1 / KG 2 classes found.'); return; }

  for (const def of KG_SUBJECTS) {
    const names = [def.name, ...def.aliases].map(norm);
    let subject = allSubjects.find((s) => names.includes(norm(s.name)));
    if (!subject) {
      log(`Create subject "${def.name}" (${def.code})`);
      if (APPLY) {
        const codeTaken = await prisma.subject.findFirst({ where: { code: def.code } });
        subject = await prisma.subject.create({ data: { name: def.name, code: codeTaken ? null : def.code } });
        allSubjects.push(subject);
      }
    } else {
      log(`Subject "${def.name}" exists as "${subject.name}"`);
    }

    for (const cls of kgClasses) {
      if (subject) {
        const existing = await prisma.subjectTeacher.findFirst({ where: { classId: cls.id, subjectId: subject.id } });
        if (existing) { log(`  ${cls.name}: already has ${def.name}`); continue; }
      }
      if (!cls.classTeacherId) {
        console.log(`  ⚠ ${cls.name}: no class teacher assigned — assign one, then re-run (a subject needs a teacher).`);
        continue;
      }
      const tName = `${cls.classTeacher.user.firstName} ${cls.classTeacher.user.lastName}`;
      log(`  ${cls.name}: link ${def.name} → teacher ${tName}`);
      if (APPLY && subject) {
        await prisma.subjectTeacher.create({ data: { classId: cls.id, subjectId: subject.id, teacherId: cls.classTeacherId } });
      }
    }
  }
}

async function renameTestAssessments() {
  const rows = await prisma.assessment.findMany({
    where: { type: 'TEST', name: { in: ['Test 1', 'Test1', 'Class Test 1', 'TEST 1', 'test 1'] } },
    select: { id: true, name: true },
  });
  if (rows.length === 0) { log('No "Test 1" assessments to rename.'); return; }
  log(`Rename ${rows.length} "Test 1" assessment(s) to "Class Score"`);
  if (APPLY) await prisma.assessment.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { name: 'Class Score' } });
}

async function main() {
  console.log(APPLY ? '=== APPLYING CHANGES ===' : '=== DRY RUN (use --apply to make changes) ===');
  const allSubjects = await prisma.subject.findMany({ orderBy: { name: 'asc' } });
  console.log('Current subjects:', allSubjects.map((s) => s.name).join(', ') || '(none)');
  await removeSubjects(allSubjects);
  await addKgSubjects(allSubjects.filter((s) => !REMOVE_PATTERNS.some((re) => re.test(s.name.trim()))));
  await renameTestAssessments();
  console.log('Done.');
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => prisma.$disconnect());
