const { Router } = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const prisma = require('../config/db');
const { authenticate, authorize, authorizeAdminOrHeadOfTeachers } = require('../middleware/auth');
const {
  isValidPhoneGH,
  formatPhoneE164,
  isStrongPassword,
} = require('../utils/validators');
const { generateStaffId } = require('../utils/staffId');
const { generateOTP, getOTPExpiry } = require('../utils/otp');
const { sendSMS } = require('../services/sms');
const { ensureStudentPortal } = require('../utils/studentPortal');

const router = Router();

// Validation middleware
const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }
  next();
};

// ─────────────────────────────────────────────────────────────────
// POST /auth/invite
// Admin invites a teacher (sends SMS with invitation code)
// ─────────────────────────────────────────────────────────────────

router.post(
  '/invite',
  [
    body('firstName').notEmpty().withMessage('First name is required'),
    body('lastName').notEmpty().withMessage('Last name is required'),
    body('phone')
      .custom((value) => {
        if (!isValidPhoneGH(value)) {
          throw new Error('Invalid Ghana phone number');
        }
        return true;
      }),
  ],
  handleValidationErrors,
  authenticate,
  authorizeAdminOrHeadOfTeachers,
  async (req, res) => {
    try {
      const { firstName, lastName, phone, classId } = req.body;
      const adminId = req.user.id;

      // Check if user already exists
      const existingUser = await prisma.user.findUnique({ where: { phone } });
      if (existingUser) {
        return res.status(400).json({ error: 'User with this phone already exists' });
      }

      // Check if an unaccepted invitation already exists for this phone
      const existingInvite = await prisma.teacherInvitation.findUnique({ where: { phone } });
      if (existingInvite && !existingInvite.accepted) {
        return res.status(400).json({ error: 'An invitation has already been sent to this phone' });
      }

      // Validate classId if provided (class teacher pre-assignment)
      if (classId) {
        const cls = await prisma.class.findUnique({ where: { id: classId } });
        if (!cls) return res.status(404).json({ error: 'Class not found' });
        if (cls.classTeacherId && cls.assistantClassTeacherId) {
          return res.status(400).json({ error: 'This class already has two class teachers assigned' });
        }
      }

      // Generate unique staff ID
      let staffId = generateStaffId(firstName, lastName);
      let attempt = 0;
      while (
        (await prisma.teacher.findUnique({ where: { staffId } })) ||
        (await prisma.teacherInvitation.findFirst({ where: { staffId, accepted: false } }))
      ) {
        staffId = generateStaffId(firstName, lastName);
        if (++attempt > 10) { staffId = `${staffId}${Date.now() % 1000}`; break; }
      }

      // Generate 6-digit invite code
      const inviteCode = String(Math.floor(100000 + Math.random() * 900000));
      const codeExpiry = new Date(Date.now() + 48 * 60 * 60 * 1000); // 48h

      // Create invitation record (with name + optional class)
      await prisma.teacherInvitation.create({
        data: {
          staffId,
          phone,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          inviteCode,
          codeExpiry,
          classId: classId || null,
          createdBy: adminId,
        },
      });

      // Send SMS with invite code
      const e164Phone = formatPhoneE164(phone);
      const smsText = `[${process.env.SCHOOL_ABBREVIATION || 'DASE'}] Welcome ${firstName}! Staff ID: ${staffId} | Code: ${inviteCode} | ${process.env.FRONTEND_URL}/invite`;
      let smsWarning = null;
      try {
        await sendSMS(e164Phone, smsText);
      } catch (smsError) {
        console.error('Invite SMS send failed:', smsError);
        smsWarning = 'Invitation created, but SMS delivery failed. Share the code manually or retry.';
      }

      res.json({
        message: smsWarning ? 'Invitation created with SMS warning' : 'Invitation sent successfully',
        warning: smsWarning,
        staffId,
        phone: '****' + phone.slice(-4),
      });
    } catch (error) {
      console.error('Invite error:', error);
      res.status(500).json({ error: 'Failed to send invitation' });
    }
  }
);

// ─────────────────────────────────────────────────────────────────
// POST /auth/verify-invite
// Teacher provides staff ID and invite code
// ─────────────────────────────────────────────────────────────────

router.post(
  '/verify-invite',
  [
    body('staffId').notEmpty().withMessage('Staff ID is required'),
    body('inviteCode')
      .isLength({ min: 6, max: 6 })
      .withMessage('Invite code must be 6 digits'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { staffId, inviteCode } = req.body;

      // Find invitation
      const invitation = await prisma.teacherInvitation.findUnique({
        where: { staffId },
      });

      if (!invitation) {
        return res.status(404).json({ error: 'Invalid staff ID' });
      }

      if (invitation.accepted) {
        return res
          .status(400)
          .json({ error: 'This invitation has already been accepted' });
      }

      if (new Date() > invitation.codeExpiry) {
        return res.status(400).json({ error: 'Invitation code has expired' });
      }

      if (invitation.inviteCode !== inviteCode) {
        return res.status(400).json({ error: 'Invalid invitation code' });
      }

      // Code is valid - generate a temporary token for password setup
      const tempToken = jwt.sign(
        { staffId, invite: true },
        process.env.JWT_SECRET,
        { expiresIn: '5m' }
      );

      res.json({
        message: 'Invitation verified',
        tempToken,
        staffId,
      });
    } catch (error) {
      console.error('Verify invite error:', error);
      res.status(500).json({ error: 'Failed to verify invitation' });
    }
  }
);

// ─────────────────────────────────────────────────────────────────
// POST /auth/set-password
// Teacher sets password after verifying invite code
// ─────────────────────────────────────────────────────────────────

router.post(
  '/set-password',
  [
    body('tempToken').notEmpty().withMessage('Temp token is required'),
    body('staffId').notEmpty().withMessage('Staff ID is required'),
    body('password')
      .custom((value) => {
        if (!isStrongPassword(value)) {
          throw new Error(
            'Password must be at least 8 chars with uppercase, lowercase, and digit'
          );
        }
        return true;
      }),
    body('confirmPassword').custom((value, { req }) => {
      if (value !== req.body.password) {
        throw new Error('Passwords do not match');
      }
      return true;
    }),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { tempToken, staffId, password } = req.body;

      // Verify temp token
      let decoded;
      try {
        decoded = jwt.verify(tempToken, process.env.JWT_SECRET);
      } catch {
        return res.status(401).json({ error: 'Invalid or expired token' });
      }

      if (decoded.staffId !== staffId || !decoded.invite) {
        return res.status(401).json({ error: 'Invalid token' });
      }

      // Get invitation
      const invitation = await prisma.teacherInvitation.findUnique({
        where: { staffId },
      });

      if (!invitation || invitation.accepted) {
        return res.status(400).json({ error: 'Invalid invitation' });
      }

      // Hash password
      const hashedPassword = await bcrypt.hash(password, 10);

      // Create User + Teacher + optionally assign class — all in one transaction
      const [user] = await prisma.$transaction(async (tx) => {
        const newUser = await tx.user.create({
          data: {
            phone: invitation.phone,
            password: hashedPassword,
            firstName: invitation.firstName || '',
            lastName: invitation.lastName || '',
            role: 'TEACHER',
          },
        });

        const newTeacher = await tx.teacher.create({
          data: { userId: newUser.id, staffId },
        });

        // Pre-assign as class teacher if invitation had a classId
        // (second class teacher if the class already has one; skipped if both slots are taken)
        if (invitation.classId) {
          const cls = await tx.class.findUnique({ where: { id: invitation.classId } });
          if (cls && !cls.classTeacherId) {
            await tx.class.update({ where: { id: cls.id }, data: { classTeacherId: newTeacher.id } });
          } else if (cls && !cls.assistantClassTeacherId) {
            await tx.class.update({ where: { id: cls.id }, data: { assistantClassTeacherId: newTeacher.id } });
          }
        }

        await tx.teacherInvitation.update({
          where: { staffId },
          data: { accepted: true, acceptedAt: new Date() },
        });

        return [newUser];
      });

      // Generate JWT
      const token = jwt.sign(
        { id: user.id, phone: user.phone, role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: '7d' }
      );

      const refreshToken = jwt.sign(
        { id: user.id },
        process.env.REFRESH_TOKEN_SECRET,
        { expiresIn: '30d' }
      );

      // Save refresh token
      await prisma.user.update({
        where: { id: user.id },
        data: { refreshToken },
      });

      res.json({
        message: 'Account created successfully',
        token,
        refreshToken,
        user: {
          id: user.id,
          phone: user.phone,
          firstName: user.firstName,
          lastName: user.lastName,
          role: user.role,
        },
        /** Invited without a pre-assigned class → subject teacher must pick subjects & classes */
        needsTeachingSetup: !invitation.classId,
      });
    } catch (error) {
      console.error('Set password error:', error);
      res.status(500).json({ error: 'Failed to create account' });
    }
  }
);

// ─────────────────────────────────────────────────────────────────
// POST /auth/login
// User logs in with staff ID or phone number
// ─────────────────────────────────────────────────────────────────

router.post(
  '/login',
  [
    body('identifier')
      .notEmpty()
      .withMessage('Staff ID or phone is required'),
    body('password').notEmpty().withMessage('Password is required'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const raw = String(req.body.identifier ?? '').trim();
      const { password } = req.body;

      /** Phone may be stored as +233… while user types 024… — try both. */
      const phoneCandidates = new Set([raw]);
      if (isValidPhoneGH(raw)) {
        const e164 = formatPhoneE164(raw);
        if (e164) phoneCandidates.add(e164);
      }

      let user;
      for (const phone of phoneCandidates) {
        const byPhone = await prisma.user.findUnique({
          where: { phone },
        });
        if (byPhone) {
          user = byPhone;
          break;
        }
      }

      if (!user) {
        const teacher = await prisma.teacher.findUnique({
          where: { staffId: raw },
          include: { user: true },
        });
        user = teacher?.user;
      }

      if (!user) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      // Verify password
      const isValidPassword = await bcrypt.compare(password, user.password);

      if (!isValidPassword) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      if (!user.isActive) {
        return res.status(403).json({ error: 'Account is inactive' });
      }

      // Generate tokens
      const token = jwt.sign(
        { id: user.id, phone: user.phone, role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: '7d' }
      );

      const refreshToken = jwt.sign(
        { id: user.id },
        process.env.REFRESH_TOKEN_SECRET,
        { expiresIn: '30d' }
      );

      // Save refresh token
      await prisma.user.update({
        where: { id: user.id },
        data: { refreshToken },
      });

      // Log teacher attendance if teacher
      if (user.role === 'TEACHER') {
        const today = new Date();
        const currentTerm = await prisma.term.findFirst({
          where: { isCurrent: true },
        });

        if (currentTerm) {
          const teacher = await prisma.teacher.findUnique({
            where: { userId: user.id },
          });

          if (teacher) {
            // Record the FIRST sign-in of the day; later logins don't overwrite it.
            const existing = await prisma.teacherAttendance.findUnique({
              where: { teacherId_date: { teacherId: teacher.id, date: today } },
            });
            if (!existing) {
              await prisma.teacherAttendance.create({
                data: {
                  teacherId: teacher.id,
                  termId: currentTerm.id,
                  date: today,
                  status: 'PRESENT',
                  checkIn: new Date(),
                },
              });
            } else if (!existing.checkIn) {
              // e.g. admin pre-marked the day; keep their status unless it was ABSENT
              await prisma.teacherAttendance.update({
                where: { id: existing.id },
                data: { checkIn: new Date(), ...(existing.status === 'ABSENT' && { status: 'PRESENT' }) },
              });
            }
          }
        }
      }

      res.json({
        message: 'Login successful',
        token,
        refreshToken,
        mustChangePassword: user.mustChangePassword,
        user: {
          id: user.id,
          phone: user.phone,
          firstName: user.firstName,
          lastName: user.lastName,
          role: user.role,
        },
      });
    } catch (error) {
      console.error('Login error:', error);
      res.status(500).json({ error: 'Login failed' });
    }
  }
);

// ─────────────────────────────────────────────────────────────────
// PASSWORD RESET (forgot-password → verify-otp → reset-password)
// ─────────────────────────────────────────────────────────────────

const OTP_TTL_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const OTP_RESEND_COOLDOWN_SECONDS = 60;

/** All the ways a Ghana phone may be stored: as typed, 0XXXXXXXXX, +233XXXXXXXXX, 233XXXXXXXXX. */
function phoneVariants(raw) {
  const typed = String(raw ?? '').trim();
  const set = new Set([typed]);
  if (isValidPhoneGH(typed)) {
    const e164 = formatPhoneE164(typed);
    if (e164) {
      set.add(e164);
      set.add(e164.slice(1));
      set.add(`0${e164.slice(4)}`);
    }
  }
  return [...set].filter(Boolean);
}

/** Find a user by phone regardless of the format it was typed or stored in. */
async function findUserByAnyPhone(raw) {
  return prisma.user.findFirst({ where: { phone: { in: phoneVariants(raw) } } });
}

const phoneRule = body('phone').custom((value) => {
  if (!isValidPhoneGH(String(value ?? ''))) {
    throw new Error('Enter a valid Ghana phone number, e.g. 0241234567');
  }
  return true;
});

// POST /auth/forgot-password — send a reset code by SMS
router.post(
  '/forgot-password',
  [phoneRule],
  handleValidationErrors,
  async (req, res) => {
    try {
      const user = await findUserByAnyPhone(req.body.phone);

      if (!user) {
        return res.status(404).json({ error: 'No account found with this phone number' });
      }
      if (!user.isActive) {
        return res.status(403).json({ error: 'This account is inactive. Please contact the school admin.' });
      }

      // OTPs are always keyed on the phone exactly as stored on the user
      const phone = user.phone;

      // Cooldown: avoid SMS spam / cost
      const latest = await prisma.oTPLog.findFirst({
        where: { phone },
        orderBy: { createdAt: 'desc' },
      });
      if (latest) {
        const secondsSince = (Date.now() - latest.createdAt.getTime()) / 1000;
        if (secondsSince < OTP_RESEND_COOLDOWN_SECONDS) {
          const wait = Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - secondsSince);
          return res.status(429).json({ error: `Please wait ${wait}s before requesting another code`, retryAfter: wait });
        }
      }

      const otp = generateOTP();
      const smsText = `[${process.env.SCHOOL_ABBREVIATION || 'DASE'}] Your password reset code is ${otp}. Valid for ${OTP_TTL_MINUTES} minutes. Do not share it.`;

      try {
        await sendSMS(formatPhoneE164(phone) || phone, smsText);
      } catch (smsError) {
        console.error('Forgot password SMS failed:', smsError.message);
        return res.status(502).json({ error: 'Could not send the SMS right now. Please try again shortly or contact the school admin.' });
      }

      // Only one live code per phone: a new code replaces older ones
      await prisma.$transaction([
        prisma.oTPLog.deleteMany({ where: { phone } }),
        prisma.oTPLog.create({ data: { phone, code: otp, expiresAt: getOTPExpiry(OTP_TTL_MINUTES) } }),
      ]);

      res.json({
        message: 'Reset code sent to your phone',
        phone: '****' + phone.slice(-4),
        expiresInMinutes: OTP_TTL_MINUTES,
        resendAfterSeconds: OTP_RESEND_COOLDOWN_SECONDS,
      });
    } catch (error) {
      console.error('Forgot password error:', error);
      res.status(500).json({ error: 'Failed to process request' });
    }
  }
);

// POST /auth/verify-otp — check the code, return a short-lived reset token
router.post(
  '/verify-otp',
  [
    phoneRule,
    body('otp').matches(/^\d{6}$/).withMessage('Code must be 6 digits'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const user = await findUserByAnyPhone(req.body.phone);
      if (!user) return res.status(400).json({ error: 'Invalid or expired code' });

      const otpRecord = await prisma.oTPLog.findFirst({
        where: { phone: user.phone, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
      });

      if (!otpRecord) {
        return res.status(400).json({ error: 'Code expired. Please request a new one.' });
      }
      if (otpRecord.attempted >= OTP_MAX_ATTEMPTS) {
        return res.status(429).json({ error: 'Too many wrong attempts. Please request a new code.' });
      }

      if (otpRecord.code !== String(req.body.otp)) {
        const updated = await prisma.oTPLog.update({
          where: { id: otpRecord.id },
          data: { attempted: { increment: 1 } },
        });
        const left = Math.max(0, OTP_MAX_ATTEMPTS - updated.attempted);
        return res.status(400).json({
          error: left > 0 ? `Incorrect code. ${left} attempt${left === 1 ? '' : 's'} left.` : 'Too many wrong attempts. Please request a new code.',
        });
      }

      // Code is single-use
      await prisma.oTPLog.deleteMany({ where: { phone: user.phone } });

      const tempToken = jwt.sign(
        { userId: user.id, phone: user.phone, resetPassword: true },
        process.env.JWT_SECRET,
        { expiresIn: '10m' }
      );

      res.json({ message: 'Code verified', tempToken });
    } catch (error) {
      console.error('Verify OTP error:', error);
      res.status(500).json({ error: 'Failed to verify code' });
    }
  }
);

// POST /auth/reset-password — set the new password with the reset token
router.post(
  '/reset-password',
  [
    body('tempToken').notEmpty().withMessage('Reset token is required'),
    body('password').custom((value) => {
      if (!isStrongPassword(String(value ?? ''))) {
        throw new Error('Password must be at least 8 chars with uppercase, lowercase, and digit');
      }
      return true;
    }),
    body('confirmPassword').custom((value, { req }) => {
      if (value !== req.body.password) throw new Error('Passwords do not match');
      return true;
    }),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      let decoded;
      try {
        decoded = jwt.verify(req.body.tempToken, process.env.JWT_SECRET);
      } catch {
        return res.status(401).json({ error: 'Reset session expired. Please start again.' });
      }
      if (!decoded?.resetPassword || !decoded.userId) {
        return res.status(401).json({ error: 'Invalid reset token' });
      }

      const user = await prisma.user.findUnique({ where: { id: decoded.userId } });
      if (!user || user.phone !== decoded.phone) {
        return res.status(401).json({ error: 'Invalid reset token' });
      }
      // Token is single-use: once the password changed after the token was issued, reject it
      if (decoded.iat && user.updatedAt.getTime() > decoded.iat * 1000 + 1000) {
        return res.status(401).json({ error: 'This reset link was already used. Please start again.' });
      }

      const hashedPassword = await bcrypt.hash(req.body.password, 10);
      await prisma.user.update({
        where: { id: user.id },
        data: {
          password: hashedPassword,
          mustChangePassword: false,
          refreshToken: null, // sign out other sessions
        },
      });

      res.json({ message: 'Password reset successfully' });
    } catch (error) {
      console.error('Reset password error:', error);
      res.status(500).json({ error: 'Failed to reset password' });
    }
  }
);

// ─────────────────────────────────────────────────────────────────
// POST /auth/parent/lookup
// Parent enters phone → get list of their children (no password needed)
// Parents are registered when students are created
// ─────────────────────────────────────────────────────────────────

router.post(
  '/parent/lookup',
  [
    body('phone')
      .custom((value) => {
        if (!isValidPhoneGH(value)) throw new Error('Invalid phone number');
        return true;
      }),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { phone } = req.body;

      // Normalize to local 0XXXXXXXXX format
      const digits = phone.replace(/\D/g, '');
      const localPhone = digits.startsWith('233') ? '0' + digits.slice(3) : digits;
      const e164Phone = '+233' + localPhone.slice(1);
      const phoneVariants = [...new Set([localPhone, e164Phone, digits])];

      // Find students by guardian phone (quick-contact, no portal account)
      const byParentPhone = await prisma.student.findMany({
        where: {
          isActive: true,
          OR: [
            { parentPhone: { in: phoneVariants } },
            { parent2Phone: { in: phoneVariants } },
          ],
        },
        select: {
          id: true,
          studentId: true,
          firstName: true,
          lastName: true,
          photo: true,
          class: { select: { id: true, name: true } },
        },
      });

      // Find students via linked Parent → User account
      const byLinkedParent = await prisma.student.findMany({
        where: {
          isActive: true,
          parent: { user: { phone: { in: phoneVariants } } },
        },
        select: {
          id: true,
          studentId: true,
          firstName: true,
          lastName: true,
          photo: true,
          class: { select: { id: true, name: true } },
        },
      });

      // Get the user ID for the parent (if exists - for portal account holders)
      const user = await prisma.user.findFirst({
        where: { phone: { in: phoneVariants }, role: 'PARENT' },
        select: { id: true },
      });

      // Merge and deduplicate
      const seen = new Set();
      const children = [...byParentPhone, ...byLinkedParent].filter((s) => {
        if (seen.has(s.id)) return false;
        seen.add(s.id);
        return true;
      });

      if (children.length === 0) {
        return res.status(404).json({ error: 'No children found for this phone number' });
      }

      // Issue a JWT scoped to this parent
      // Include user ID if they have a portal account, otherwise use phone
      const token = jwt.sign(
        { 
          id: user?.id || null,
          phone: localPhone, 
          role: 'PARENT' 
        },
        process.env.JWT_SECRET,
        { expiresIn: '7d' }
      );

      res.json({ children, token });
    } catch (error) {
      console.error('Parent lookup error:', error);
      res.status(500).json({ error: 'Lookup failed' });
    }
  }
);

// ─────────────────────────────────────────────────────────────────
// POST /auth/refresh
// Refresh JWT token
// ─────────────────────────────────────────────────────────────────

router.post(
  '/refresh',
  [body('refreshToken').notEmpty().withMessage('Refresh token is required')],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { refreshToken } = req.body;

      // Verify refresh token
      let decoded;
      try {
        decoded = jwt.verify(refreshToken, process.env.REFRESH_TOKEN_SECRET);
      } catch {
        return res.status(401).json({ error: 'Invalid refresh token' });
      }

      // Find user and verify token matches
      const user = await prisma.user.findUnique({
        where: { id: decoded.id },
      });

      if (!user || user.refreshToken !== refreshToken) {
        return res.status(401).json({ error: 'Refresh token mismatch' });
      }

      // Generate new JWT
      const newToken = jwt.sign(
        { id: user.id, phone: user.phone, role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: '7d' }
      );

      res.json({
        message: 'Token refreshed',
        token: newToken,
      });
    } catch (error) {
      console.error('Refresh error:', error);
      res.status(500).json({ error: 'Failed to refresh token' });
    }
  }
);

// ─────────────────────────────────────────────────────────────────
// POST /auth/teaching-assignments
// Subject-only teachers: register which subjects they teach and for which classes
// (Class teachers manage subject assignments via class settings.)
// ─────────────────────────────────────────────────────────────────

router.post(
  '/teaching-assignments',
  authenticate,
  authorize('TEACHER'),
  [
    body('assignments').isArray({ min: 1 }).withMessage('At least one assignment is required'),
    body('assignments.*.subjectId').notEmpty().withMessage('Each assignment needs subjectId'),
    body('assignments.*.classId').notEmpty().withMessage('Each assignment needs classId'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { assignments: raw } = req.body;

      const teacher = await prisma.teacher.findUnique({
        where: { userId: req.user.id },
        include: { classTeacherOf: { select: { id: true } } },
      });

      if (!teacher) {
        return res.status(404).json({ error: 'Teacher profile not found' });
      }

      if (teacher.classTeacherOf) {
        return res.status(400).json({
          error: 'Class teachers assign subjects from class settings, not this screen.',
        });
      }

      const seen = new Set();
      const pairs = [];
      for (const row of raw) {
        const subjectId = String(row.subjectId ?? '').trim();
        const classId = String(row.classId ?? '').trim();
        const key = `${subjectId}:${classId}`;
        if (!subjectId || !classId) {
          return res.status(400).json({ error: 'Each assignment must have subjectId and classId' });
        }
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push({ subjectId, classId });
      }

      if (pairs.length === 0) {
        return res.status(400).json({ error: 'Add at least one subject and class pair' });
      }

      for (const { subjectId, classId } of pairs) {
        const [subject, cls] = await Promise.all([
          prisma.subject.findUnique({ where: { id: subjectId } }),
          prisma.class.findUnique({ where: { id: classId } }),
        ]);
        if (!subject || !cls) {
          return res.status(400).json({ error: 'Invalid subject or class selected' });
        }
      }

      await prisma.subjectTeacher.createMany({
        data: pairs.map((p) => ({
          teacherId: teacher.id,
          subjectId: p.subjectId,
          classId: p.classId,
        })),
        skipDuplicates: true,
      });

      res.json({ message: 'Teaching assignments saved' });
    } catch (err) {
      console.error('POST /auth/teaching-assignments', err);
      res.status(500).json({ error: 'Failed to save assignments' });
    }
  }
);

// ─────────────────────────────────────────────────────────────────
// GET /auth/me
// Returns current user's profile + teacher context (if TEACHER)
// ─────────────────────────────────────────────────────────────────

router.get('/me', authenticate, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        id: true,
        phone: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        mustChangePassword: true,
        teacherProfile: {
          select: {
            id: true,
            staffId: true,
            isHeadOfTeachers: true,
            classTeacherOf: {
              select: { id: true, name: true, level: true },
            },
            assistantClassTeacherOf: {
              select: { id: true, name: true, level: true },
            },
            subjectTeachers: {
              select: {
                classId: true,
                class: { select: { id: true, name: true } },
                subjectId: true,
                subject: { select: { id: true, name: true } },
              },
            },
          },
        },
      },
    });

    if (!user) return res.status(404).json({ message: 'User not found' });

    // Second class teacher is treated as class teacher of that class
    if (user.teacherProfile) {
      const tp = user.teacherProfile;
      tp.isAssistantClassTeacher = !tp.classTeacherOf && Boolean(tp.assistantClassTeacherOf);
      if (!tp.classTeacherOf && tp.assistantClassTeacherOf) tp.classTeacherOf = tp.assistantClassTeacherOf;
    }

    const needsTeachingSetup =
      user.role === 'TEACHER' &&
      user.teacherProfile &&
      !user.teacherProfile.classTeacherOf &&
      (user.teacherProfile.subjectTeachers?.length ?? 0) === 0;

    res.json({ user, needsTeachingSetup, mustChangePassword: user.mustChangePassword });
  } catch (err) {
    console.error('GET /auth/me', err);
    res.status(500).json({ message: 'Failed to fetch profile' });
  }
});

// ─────────────────────────────────────────────────────────────────
// PUT /auth/me — update own profile (name, email)
// ─────────────────────────────────────────────────────────────────

router.put(
  '/me',
  authenticate,
  [
    body('firstName').optional().trim().notEmpty().withMessage('First name cannot be empty'),
    body('lastName').optional().trim().notEmpty().withMessage('Last name cannot be empty'),
    body('email').optional({ values: 'null' }).isEmail().withMessage('Invalid email address'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { firstName, lastName, email } = req.body;
      const data = {};

      if (firstName !== undefined) data.firstName = firstName.trim();
      if (lastName !== undefined) data.lastName = lastName.trim();
      if (email !== undefined) data.email = email ? String(email).trim() : null;

      const user = await prisma.user.update({
        where: { id: req.user.id },
        data,
        select: {
          id: true,
          phone: true,
          email: true,
          firstName: true,
          lastName: true,
          role: true,
          mustChangePassword: true,
          teacherProfile: {
            select: {
              id: true,
              staffId: true,
              classTeacherOf: {
                select: { id: true, name: true, level: true },
              },
              subjectTeachers: {
                select: {
                  classId: true,
                  class: { select: { id: true, name: true } },
                  subjectId: true,
                  subject: { select: { id: true, name: true } },
                },
              },
            },
          },
        },
      });

      res.json({ message: 'Profile updated', user });
    } catch (err) {
      console.error('PUT /auth/me', err);
      res.status(500).json({ message: 'Failed to update profile' });
    }
  }
);

// ─────────────────────────────────────────────────────────────────
// POST /auth/change-password — staff/admin change own password
// ─────────────────────────────────────────────────────────────────

router.post(
  '/change-password',
  authenticate,
  [
    body('currentPassword').notEmpty().withMessage('Current password is required'),
    body('newPassword')
      .isLength({ min: 8 })
      .withMessage('New password must be at least 8 characters'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { currentPassword, newPassword } = req.body;

      if (!isStrongPassword(newPassword)) {
        return res.status(400).json({
          error: 'Password must include uppercase, lowercase, and a number',
        });
      }

      const user = await prisma.user.findUnique({ where: { id: req.user.id } });
      if (!user) return res.status(404).json({ error: 'User not found' });

      const valid = await bcrypt.compare(String(currentPassword), user.password);
      if (!valid) {
        return res.status(400).json({ error: 'Current password is incorrect' });
      }

      const hashed = await bcrypt.hash(newPassword, 10);
      await prisma.user.update({
        where: { id: user.id },
        data: { password: hashed, mustChangePassword: false },
      });

      res.json({ message: 'Password updated successfully' });
    } catch (err) {
      console.error('POST /auth/change-password', err);
      res.status(500).json({ error: 'Failed to change password' });
    }
  }
);

// ─────────────────────────────────────────────────────────────────
// POST /auth/student/login — student ID only
// ─────────────────────────────────────────────────────────────────

router.post(
  '/student/login',
  [body('studentId').notEmpty().withMessage('Student ID is required')],
  handleValidationErrors,
  async (req, res) => {
    try {
      const { studentId } = req.body;
      const student = await prisma.student.findFirst({
        where: { studentId: String(studentId).trim(), isActive: true },
        select: {
          id: true,
          studentId: true,
          firstName: true,
          lastName: true,
          class: { select: { id: true, name: true } },
        },
      });

      if (!student) {
        return res.status(401).json({ error: 'Invalid student ID' });
      }

      await ensureStudentPortal(prisma, student, { mustChangePin: false });

      const profile = await prisma.studentProfile.findFirst({
        where: { studentDbId: student.id },
        include: { user: true },
      });

      if (!profile || !profile.user.isActive) {
        return res.status(401).json({ error: 'Invalid student ID' });
      }

      const token = jwt.sign(
        {
          id: profile.user.id,
          role: 'STUDENT',
          studentDbId: student.id,
          schoolStudentId: student.studentId,
        },
        process.env.JWT_SECRET,
        { expiresIn: '12h' }
      );

      res.json({
        token,
        student,
      });
    } catch (error) {
      console.error('Student login error:', error);
      res.status(500).json({ error: 'Login failed' });
    }
  }
);

// POST /auth/student/change-pin
router.post(
  '/student/change-pin',
  authenticate,
  [
    body('currentPin').notEmpty(),
    body('newPin').isLength({ min: 4, max: 6 }).withMessage('PIN must be 4-6 digits'),
  ],
  handleValidationErrors,
  async (req, res) => {
    try {
      if (req.user.role !== 'STUDENT') {
        return res.status(403).json({ error: 'Access denied' });
      }

      const profile = await prisma.studentProfile.findUnique({
        where: { userId: req.user.id },
        include: { user: true },
      });
      if (!profile) return res.status(404).json({ error: 'Profile not found' });

      const valid = await bcrypt.compare(String(req.body.currentPin), profile.user.password);
      if (!valid) return res.status(401).json({ error: 'Current PIN is incorrect' });

      const hashed = await bcrypt.hash(String(req.body.newPin), 10);
      await prisma.$transaction([
        prisma.user.update({ where: { id: profile.userId }, data: { password: hashed } }),
        prisma.studentProfile.update({
          where: { id: profile.id },
          data: { mustChangePin: false },
        }),
      ]);

      res.json({ message: 'PIN changed successfully' });
    } catch (error) {
      console.error('Change PIN error:', error);
      res.status(500).json({ error: 'Failed to change PIN' });
    }
  }
);

module.exports = router;
