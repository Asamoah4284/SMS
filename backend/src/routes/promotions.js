const { Router } = require('express');
const prisma = require('../config/db');
const { authenticate, authorize } = require('../middleware/auth');
const { renumberClassesStudentIds } = require('../utils/studentId');

const router = Router();
router.use(authenticate);

const PROMOTION_PASS_MARK = 50;
const isThirdTerm = (term) => Boolean(term && /third|3rd|term\s*3|\b3\b/i.test(term.name));

/**
 * Promotion context:
 *  - currentTerm / isThirdTerm: promotions are meant to happen after Third Term results
 *  - resultsTerm: the term whose results drive suggestions (current term if third, else latest third term)
 *  - since: students promoted INTO a class after this date are not promoted again (prevents double promotion)
 */
async function getPromotionContext() {
  const currentTerm = await prisma.term.findFirst({ where: { isCurrent: true } });
  let resultsTerm = isThirdTerm(currentTerm) ? currentTerm : null;
  if (!resultsTerm) {
    const terms = await prisma.term.findMany({ orderBy: [{ year: 'desc' }, { startDate: 'desc' }] });
    resultsTerm = terms.find(isThirdTerm) || null;
  }
  const fallback = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000);
  const since = currentTerm?.startDate && currentTerm.startDate > fallback ? currentTerm.startDate : fallback;
  return { currentTerm, isThirdTerm: isThirdTerm(currentTerm), resultsTerm, since };
}

/** IDs of students already promoted into `classId` since `since` (they must not be promoted again). */
async function recentlyPromotedInto(classId, since) {
  const rows = await prisma.promotionDecision.findMany({
    where: {
      action: 'PROMOTE',
      targetClassId: classId,
      batch: { status: 'FINALIZED', finalizedAt: { gte: since } },
    },
    select: { studentId: true },
  });
  return new Set(rows.map((r) => r.studentId));
}

/** Suggested decision per student from the results term: average >= pass mark (or teacher override) → PROMOTE. */
async function suggestionsFor(studentIds, resultsTerm) {
  const out = {};
  if (!resultsTerm || studentIds.length === 0) return out;
  const results = await prisma.result.findMany({
    where: { termId: resultsTerm.id, studentId: { in: studentIds } },
    select: { studentId: true, totalScore: true, isPromoted: true },
  });
  const by = {};
  for (const r of results) (by[r.studentId] ??= []).push(r);
  for (const id of studentIds) {
    const rows = by[id];
    if (!rows?.length) { out[id] = { action: null, average: null, reason: 'No results' }; continue; }
    const scores = rows.map((r) => r.totalScore).filter((s) => s != null);
    const average = scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100 : null;
    const override = rows.find((r) => r.isPromoted !== null && r.isPromoted !== undefined);
    const promote = override ? Boolean(override.isPromoted) : (average ?? 0) >= PROMOTION_PASS_MARK;
    out[id] = { action: promote ? 'PROMOTE' : 'REPEAT', average, reason: promote ? 'Passed' : `Average below ${PROMOTION_PASS_MARK}` };
  }
  return out;
}

async function nextClassOf(source) {
  return prisma.class.findFirst({
    where: { classNumber: { gt: source.classNumber } },
    select: { id: true, name: true, level: true, classNumber: true },
    orderBy: { classNumber: 'asc' },
  });
}

async function getTeacherClass(req) {
  return prisma.class.findFirst({
    where: { OR: [{ classTeacher: { userId: req.user.id } }, { assistantClassTeacher: { userId: req.user.id } }] },
    select: { id: true, name: true, classNumber: true },
  });
}

async function allowedSourceClass(req, classId) {
  if (req.user.role === 'ADMIN') {
    return prisma.class.findUnique({ where: { id: classId } });
  }
  if (req.user.role !== 'TEACHER') return null;
  const teacherClass = await getTeacherClass(req);
  return teacherClass?.id === classId ? teacherClass : null;
}

router.get('/classes', authorize('ADMIN', 'TEACHER'), async (req, res) => {
  try {
    const where = req.user.role === 'ADMIN'
      ? {}
      : { OR: [{ classTeacher: { userId: req.user.id } }, { assistantClassTeacher: { userId: req.user.id } }] };
    const select = { id: true, name: true, level: true, classNumber: true, _count: { select: { students: { where: { isActive: true } } } } };
    const [classes, allClasses] = await Promise.all([
      prisma.class.findMany({ where, select, orderBy: { classNumber: 'asc' } }), // classes you can promote FROM
      prisma.class.findMany({ select, orderBy: { classNumber: 'asc' } }), // every class, for "promote TO"
    ]);
    res.json({ classes, allClasses });
  } catch (error) {
    console.error('GET /promotions/classes', error);
    res.status(500).json({ message: 'Failed to load promotion classes' });
  }
});

router.get('/context', authorize('ADMIN', 'TEACHER'), async (req, res) => {
  try {
    const ctx = await getPromotionContext();
    res.json({
      currentTerm: ctx.currentTerm ? { id: ctx.currentTerm.id, name: ctx.currentTerm.name, year: ctx.currentTerm.year } : null,
      isThirdTerm: ctx.isThirdTerm,
      resultsTerm: ctx.resultsTerm ? { id: ctx.resultsTerm.id, name: ctx.resultsTerm.name, year: ctx.resultsTerm.year } : null,
      passMark: PROMOTION_PASS_MARK,
    });
  } catch (error) {
    console.error('GET /promotions/context', error);
    res.status(500).json({ message: 'Failed to load promotion context' });
  }
});

router.get('/roster', authorize('ADMIN', 'TEACHER'), async (req, res) => {
  try {
    const sourceClassId = String(req.query.classId || '');
    const source = await allowedSourceClass(req, sourceClassId);
    if (!source) return res.status(403).json({ message: 'You cannot prepare promotions for this class' });

    const ctx = await getPromotionContext();
    const [allStudents, suggestedTarget, justPromoted] = await Promise.all([
      prisma.student.findMany({
        where: { classId: sourceClassId, isActive: true },
        select: { id: true, studentId: true, firstName: true, lastName: true },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      }),
      nextClassOf(source),
      recentlyPromotedInto(sourceClassId, ctx.since),
    ]);
    // Students who were just promoted into this class are not up for promotion again
    const students = allStudents.filter((s) => !justPromoted.has(s.id));
    const suggestions = await suggestionsFor(students.map((s) => s.id), ctx.resultsTerm);

    const draft = await prisma.promotionBatch.findFirst({
      where: { sourceClassId, status: 'DRAFT' },
      orderBy: { createdAt: 'desc' },
      include: { decisions: true, sourceClass: { select: { name: true } } },
    });
    res.json({
      sourceClass: source,
      suggestedTarget,
      students,
      suggestions,
      draft,
      alreadyPromotedCount: allStudents.length - students.length,
      resultsTerm: ctx.resultsTerm ? { id: ctx.resultsTerm.id, name: ctx.resultsTerm.name, year: ctx.resultsTerm.year } : null,
      isThirdTerm: ctx.isThirdTerm,
    });
  } catch (error) {
    console.error('GET /promotions/roster', error);
    res.status(500).json({ message: 'Failed to load promotion roster' });
  }
});

router.post('/drafts', authorize('ADMIN', 'TEACHER'), async (req, res) => {
  try {
    const { sourceClassId, decisions } = req.body || {};
    const source = await allowedSourceClass(req, sourceClassId);
    if (!source) return res.status(403).json({ message: 'You cannot prepare promotions for this class' });
    if (!Array.isArray(decisions) || decisions.length === 0) {
      return res.status(400).json({ message: 'At least one student decision is required' });
    }

    const studentIds = decisions.map((decision) => decision.studentId);
    const students = await prisma.student.findMany({
      where: { id: { in: studentIds }, classId: sourceClassId, isActive: true },
      select: { id: true },
    });
    if (students.length !== studentIds.length) {
      return res.status(400).json({ message: 'All selected students must belong to the source class' });
    }

    const targetIds = decisions
      .filter((decision) => decision.action === 'PROMOTE')
      .map((decision) => decision.targetClassId)
      .filter(Boolean);
    if (targetIds.length !== decisions.filter((decision) => decision.action === 'PROMOTE').length) {
      return res.status(400).json({ message: 'Promoted students require a destination class' });
    }
    const validTargets = await prisma.class.findMany({ where: { id: { in: targetIds } }, select: { id: true } });
    if (validTargets.length !== new Set(targetIds).size) {
      return res.status(400).json({ message: 'One or more destination classes are invalid' });
    }

    const batch = await prisma.promotionBatch.create({
      data: {
        sourceClassId,
        targetClassId: targetIds[0] || null,
        createdById: req.user.id,
        decisions: {
          create: decisions.map((decision) => ({
            studentId: decision.studentId,
            action: decision.action,
            targetClassId: decision.action === 'PROMOTE' ? decision.targetClassId : null,
            note: decision.note || null,
          })),
        },
      },
      include: { decisions: true, sourceClass: { select: { name: true } } },
    });
    res.status(201).json({ batch });
  } catch (error) {
    console.error('POST /promotions/drafts', error);
    res.status(500).json({ message: 'Failed to save promotion recommendations' });
  }
});

// ─── POST /promotions/auto ───────────────────────────────────────────────────
// Admin: promote every class in one go using Third Term results.
// Body: { dryRun?: boolean, graduateTopClass?: boolean, force?: boolean }
//  - Each student: avg >= pass mark (or the teacher's Promote/Repeat override on the Results page) → next class,
//    otherwise repeats. Students without results are promoted.
//  - Decisions are taken from a snapshot first, so a student is never promoted twice in one run.
//  - Classes already promoted this cycle are skipped, so running it again is safe.
//  - Top class: left as-is unless graduateTopClass=true (then marked as left school).
router.post('/auto', authorize('ADMIN'), async (req, res) => {
  try {
    const { dryRun = false, graduateTopClass = false, force = false } = req.body || {};
    const ctx = await getPromotionContext();
    if (!ctx.isThirdTerm && !force) {
      return res.status(400).json({
        message: 'Auto-promotion is available after Third Term. Set the Third Term as the current term first.',
      });
    }

    const classes = await prisma.class.findMany({
      select: { id: true, name: true, level: true, classNumber: true },
      orderBy: { classNumber: 'asc' },
    });

    const recentBatches = await prisma.promotionBatch.findMany({
      where: { status: 'FINALIZED', finalizedAt: { gte: ctx.since } },
      select: { sourceClassId: true, decisions: { where: { action: 'PROMOTE' }, select: { studentId: true } } },
    });
    const alreadyDoneClassIds = new Set(recentBatches.map((b) => b.sourceClassId));
    const alreadyPromotedStudentIds = new Set(recentBatches.flatMap((b) => b.decisions.map((d) => d.studentId)));

    const plan = [];
    for (let i = 0; i < classes.length; i++) {
      const cls = classes[i];
      const target = classes[i + 1] || null;
      const students = (await prisma.student.findMany({
        where: { classId: cls.id, isActive: true },
        select: { id: true, studentId: true, firstName: true, lastName: true },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
      })).filter((s) => !alreadyPromotedStudentIds.has(s.id));

      const entry = { classId: cls.id, className: cls.name, target: target ? { id: target.id, name: target.name } : null, promote: [], repeat: [], leave: [], skipped: null };
      if (alreadyDoneClassIds.has(cls.id)) { entry.skipped = 'Already promoted this cycle'; plan.push(entry); continue; }
      if (students.length === 0) { entry.skipped = 'No students'; plan.push(entry); continue; }
      if (!target && !graduateTopClass) { entry.skipped = 'Top class — no class to promote into'; plan.push(entry); continue; }

      const suggestions = await suggestionsFor(students.map((s) => s.id), ctx.resultsTerm);
      for (const s of students) {
        const sug = suggestions[s.id];
        const row = { id: s.id, studentId: s.studentId, name: `${s.firstName} ${s.lastName}`, average: sug?.average ?? null };
        if (!target) entry.leave.push(row);
        else if (sug?.action === 'REPEAT') entry.repeat.push(row);
        else entry.promote.push(row);
      }
      plan.push(entry);
    }

    const summary = {
      resultsTerm: ctx.resultsTerm ? `${ctx.resultsTerm.name} ${ctx.resultsTerm.year}` : null,
      promote: plan.reduce((n, p) => n + p.promote.length, 0),
      repeat: plan.reduce((n, p) => n + p.repeat.length, 0),
      leave: plan.reduce((n, p) => n + p.leave.length, 0),
    };
    if (dryRun) return res.json({ dryRun: true, summary, plan });

    const actionable = plan.filter((p) => !p.skipped && (p.promote.length || p.repeat.length || p.leave.length));
    if (actionable.length === 0) return res.status(400).json({ message: 'Nothing to promote', summary, plan });

    const affected = new Set();
    await prisma.$transaction(async (tx) => {
      for (const p of actionable) {
        affected.add(p.classId);
        if (p.target) affected.add(p.target.id);
        // stale drafts for this class are replaced by this run
        await tx.promotionBatch.deleteMany({ where: { sourceClassId: p.classId, status: 'DRAFT' } });
        await tx.promotionBatch.create({
          data: {
            sourceClassId: p.classId,
            targetClassId: p.target?.id ?? null,
            status: 'FINALIZED',
            createdById: req.user.id,
            finalizedById: req.user.id,
            finalizedAt: new Date(),
            decisions: {
              create: [
                ...p.promote.map((s) => ({ studentId: s.id, action: 'PROMOTE', targetClassId: p.target.id, note: 'Auto-promotion' })),
                ...p.repeat.map((s) => ({ studentId: s.id, action: 'REPEAT', note: 'Auto-promotion' })),
                ...p.leave.map((s) => ({ studentId: s.id, action: 'WITHDRAW', note: 'Auto-promotion: completed top class' })),
              ],
            },
          },
        });
      }
      // Move students only after every decision is recorded (snapshot-based, no double moves)
      for (const p of actionable) {
        if (p.promote.length) {
          await tx.student.updateMany({ where: { id: { in: p.promote.map((s) => s.id) } }, data: { classId: p.target.id } });
        }
        if (p.leave.length) {
          await tx.student.updateMany({ where: { id: { in: p.leave.map((s) => s.id) } }, data: { classId: null, isActive: false, leftAt: new Date(), leftReason: 'Completed top class (auto-promotion)', lastClassName: p.className ?? null } });
        }
      }
    }, { timeout: 120_000, maxWait: 15_000 });

    await renumberClassesStudentIds(prisma, [...affected]);
    res.json({ message: 'Auto-promotion completed', summary, plan });
  } catch (error) {
    console.error('POST /promotions/auto', error);
    res.status(500).json({ message: 'Failed to run auto-promotion' });
  }
});

router.post('/:id/finalize', authorize('ADMIN'), async (req, res) => {
  try {
    const batch = await prisma.promotionBatch.findUnique({
      where: { id: req.params.id },
      include: { decisions: true, sourceClass: { select: { name: true } } },
    });
    if (!batch) return res.status(404).json({ message: 'Promotion draft not found' });
    if (batch.status === 'FINALIZED') return res.status(400).json({ message: 'Promotion is already finalized' });

    const ctx = await getPromotionContext();
    const justPromoted = await recentlyPromotedInto(batch.sourceClassId, ctx.since);
    const sourceStudents = (await prisma.student.findMany({
      where: { classId: batch.sourceClassId, isActive: true },
      select: { id: true },
    })).filter((student) => !justPromoted.has(student.id));
    const decisionIds = new Set(batch.decisions.map((decision) => decision.studentId));
    if (sourceStudents.some((student) => !decisionIds.has(student.id))) {
      return res.status(400).json({ message: 'Every active student must have a promotion decision. Reload the class and save recommendations again.' });
    }
    // Only act on students still in the source class (protects against double promotion)
    const stillHere = new Set(sourceStudents.map((student) => student.id));
    batch.decisions = batch.decisions.filter((decision) => stillHere.has(decision.studentId));

    const affectedClasses = new Set([batch.sourceClassId]);
    await prisma.$transaction(async (tx) => {
      for (const decision of batch.decisions) {
        if (decision.action === 'PROMOTE') {
          await tx.student.update({
            where: { id: decision.studentId },
            data: { classId: decision.targetClassId, isActive: true },
          });
          affectedClasses.add(decision.targetClassId);
        } else if (decision.action === 'REPEAT') {
          await tx.student.update({
            where: { id: decision.studentId },
            data: { classId: batch.sourceClassId, isActive: true },
          });
        } else {
          await tx.student.update({
            where: { id: decision.studentId },
            data: {
              classId: null,
              isActive: false,
              leftAt: new Date(),
              leftReason: decision.note || 'Withdrawn at promotion',
              lastClassName: batch.sourceClass?.name ?? null,
            },
          });
        }
      }
      await tx.promotionBatch.update({
        where: { id: batch.id },
        data: { status: 'FINALIZED', finalizedById: req.user.id, finalizedAt: new Date() },
      });
    });

    await renumberClassesStudentIds(prisma, [...affectedClasses]);
    res.json({ message: 'Promotion finalized successfully' });
  } catch (error) {
    console.error('POST /promotions/:id/finalize', error);
    res.status(500).json({ message: 'Failed to finalize promotion' });
  }
});

module.exports = router;
