const jwt = require('jsonwebtoken');

/**
 * Verify JWT access token and attach user info to req.user
 */
function authenticate(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'No token provided' });
  }

  const token = authHeader.split(' ')[1];

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const normalizedRole =
      typeof payload.role === 'string' ? payload.role.trim().toUpperCase() : '';
    req.user = {
      id: payload.id,
      phone: payload.phone,
      role: normalizedRole,
    };
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Token expired' });
    }
    return res.status(401).json({ message: 'Invalid token' });
  }
}

/**
 * Restrict access to specific roles.
 * Usage: authorize('ADMIN', 'TEACHER')
 */
function authorize(...roles) {
  const allowedRoles = roles.map((role) => String(role).trim().toUpperCase());
  return (req, res, next) => {
    const currentRole = typeof req.user?.role === 'string' ? req.user.role.trim().toUpperCase() : '';
    if (!req.user || !allowedRoles.includes(currentRole)) {
      return res.status(403).json({ message: 'Access denied' });
    }
    next();
  };
}

/**
 * Admins, or a teacher flagged as Head of Teachers (e.g. adding / managing teachers).
 */
async function authorizeAdminOrHeadOfTeachers(req, res, next) {
  try {
    if (req.user?.role === 'ADMIN') return next();
    if (req.user?.role === 'TEACHER') {
      const prisma = require('../config/db');
      const t = await prisma.teacher.findUnique({
        where: { userId: req.user.id },
        select: { isHeadOfTeachers: true },
      });
      if (t?.isHeadOfTeachers) {
        req.user.isHeadOfTeachers = true;
        return next();
      }
    }
    return res.status(403).json({ message: 'Access denied' });
  } catch (err) {
    console.error('authorizeAdminOrHeadOfTeachers', err);
    return res.status(500).json({ message: 'Authorization check failed' });
  }
}

module.exports = { authenticate, authorize, authorizeAdminOrHeadOfTeachers };
