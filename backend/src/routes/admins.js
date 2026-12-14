const { Router } = require('express');
const bcrypt = require('bcryptjs');
const prisma = require('../config/db');
const { authenticate, authorize } = require('../middleware/auth');
const { isValidPhoneGH, formatPhoneE164, isStrongPassword } = require('../utils/validators');

const router = Router();
router.use(authenticate, authorize('ADMIN'));

function phoneVariants(raw) {
  const typed = String(raw ?? '').trim();
  const set = new Set([typed]);
  const e164 = isValidPhoneGH(typed) ? formatPhoneE164(typed) : '';
  if (e164) { set.add(e164); set.add(e164.slice(1)); set.add(`0${e164.slice(4)}`); }
  return [...set].filter(Boolean);
}

// GET /admins — all admin accounts + school-wide headcounts
router.get('/', async (req, res) => {
  try {
    const [admins, teachers, activeTeachers, students, activeStudents] = await Promise.all([
      prisma.user.findMany({
        where: { role: 'ADMIN' },
        select: { id: true, firstName: true, lastName: true, phone: true, email: true, isActive: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.teacher.count(),
      prisma.teacher.count({ where: { user: { isActive: true } } }),
      prisma.student.count(),
      prisma.student.count({ where: { isActive: true } }),
    ]);
    res.json({
      admins: admins.map((a) => ({ ...a, isMe: a.id === req.user.id })),
      counts: { admins: admins.length, teachers, activeTeachers, students, activeStudents },
    });
  } catch (err) {
    console.error('GET /admins', err);
    res.status(500).json({ message: 'Failed to load admins' });
  }
});

// POST /admins — create another admin login
router.post('/', async (req, res) => {
  try {
    const firstName = String(req.body.firstName || '').trim();
    const lastName = String(req.body.lastName || '').trim();
    const phone = String(req.body.phone || '').trim();
    const password = String(req.body.password || '');
    if (!firstName || !lastName) return res.status(400).json({ message: 'First and last name are required' });
    if (!isValidPhoneGH(phone)) return res.status(400).json({ message: 'Enter a valid Ghana phone number' });
    if (!isStrongPassword(password)) {
      return res.status(400).json({ message: 'Password must be 8+ characters with uppercase, lowercase and a number' });
    }
    const existing = await prisma.user.findFirst({ where: { phone: { in: phoneVariants(phone) } } });
    if (existing) {
      return res.status(400).json({ message: `This phone already belongs to ${existing.firstName} ${existing.lastName} (${existing.role})` });
    }
    const admin = await prisma.user.create({
      data: {
        firstName, lastName, phone, role: 'ADMIN', isActive: true,
        password: await bcrypt.hash(password, 10),
        mustChangePassword: true, // they choose their own password on first login
      },
      select: { id: true, firstName: true, lastName: true, phone: true, isActive: true, createdAt: true },
    });
    res.status(201).json({ message: 'Admin created', admin });
  } catch (err) {
    console.error('POST /admins', err);
    res.status(500).json({ message: 'Failed to create admin' });
  }
});

// PATCH /admins/:id — activate / deactivate (cannot change yourself or remove the last active admin)
router.patch('/:id', async (req, res) => {
  try {
    if (req.params.id === req.user.id) return res.status(400).json({ message: 'You cannot change your own account here' });
    const target = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!target || target.role !== 'ADMIN') return res.status(404).json({ message: 'Admin not found' });
    const isActive = Boolean(req.body.isActive);
    if (!isActive) {
      const activeAdmins = await prisma.user.count({ where: { role: 'ADMIN', isActive: true } });
      if (activeAdmins <= 1) return res.status(400).json({ message: 'At least one active admin is required' });
    }
    await prisma.user.update({
      where: { id: target.id },
      data: { isActive, ...(isActive ? {} : { refreshToken: null }) },
    });
    res.json({ message: isActive ? 'Admin activated' : 'Admin deactivated' });
  } catch (err) {
    console.error('PATCH /admins/:id', err);
    res.status(500).json({ message: 'Failed to update admin' });
  }
});

module.exports = router;
