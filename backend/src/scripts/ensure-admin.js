/**
 * Create (or reset the password of) an ADMIN login.
 *
 *   node src/scripts/ensure-admin.js --phone 0241234567 --password 'Secret123' [--first Jane --last Doe] [--apply]
 *
 * Without --apply it only reports what it would do.
 * If the phone already belongs to a non-admin (e.g. a teacher), it stops: changing that role
 * would remove their teacher access, so decide that explicitly.
 */

require('dotenv').config();
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { isValidPhoneGH, formatPhoneE164, isStrongPassword } = require('../utils/validators');

const prisma = new PrismaClient();

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const phone = String(arg('phone') || '').trim();
  const password = arg('password');
  const firstName = arg('first') || 'School';
  const lastName = arg('last') || 'Admin';
  const apply = process.argv.includes('--apply');

  if (!isValidPhoneGH(phone)) throw new Error('Valid Ghana --phone is required');
  if (!password || !isStrongPassword(password)) {
    throw new Error('--password must be 8+ chars with uppercase, lowercase and a digit');
  }

  const e164 = formatPhoneE164(phone);
  const variants = [...new Set([phone, e164, e164.slice(1), `0${e164.slice(4)}`])];
  const existing = await prisma.user.findFirst({ where: { phone: { in: variants } } });

  if (existing && existing.role !== 'ADMIN') {
    console.log(`⚠ ${existing.phone} belongs to ${existing.firstName} ${existing.lastName} (${existing.role}). Not changed.`);
    process.exitCode = 2;
    return;
  }

  const hash = await bcrypt.hash(password, 10);
  if (existing) {
    console.log(`${apply ? '' : '[dry-run] '}Reset password for admin ${existing.firstName} ${existing.lastName} (${existing.phone})`);
    if (apply) {
      await prisma.user.update({
        where: { id: existing.id },
        data: { password: hash, isActive: true, mustChangePassword: false },
      });
    }
  } else {
    console.log(`${apply ? '' : '[dry-run] '}Create admin ${firstName} ${lastName} (${phone})`);
    if (apply) {
      await prisma.user.create({
        data: { phone, password: hash, firstName, lastName, role: 'ADMIN', isActive: true, mustChangePassword: false },
      });
    }
  }
  if (apply) console.log('✓ Done');
}

main()
  .catch((e) => { console.error(e.message); process.exit(1); })
  .finally(() => prisma.$disconnect());
