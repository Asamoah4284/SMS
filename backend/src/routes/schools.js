const { Router } = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const school = require('../config/school');
const prisma = require('../config/db');
const { authenticate, authorize } = require('../middleware/auth');

const router = Router();

const SIGNATURE_KEY = 'headTeacherSignature';
const DEFAULT_SIGNATURE = path.join(__dirname, '../../assets/head-signature.jpg');
const uploadDir = path.join(__dirname, '../../uploads');

async function getSetting(key) {
  const row = await prisma.schoolSetting.findUnique({ where: { key } });
  return row || null;
}

/** Relative API path for the head teacher's signature (cache-busted). */
async function signaturePath() {
  const row = await getSetting(SIGNATURE_KEY).catch(() => null);
  const v = row ? new Date(row.updatedAt).getTime() : 'default';
  return `/schools/signature?v=${v}`;
}

// ─────────────────────────────────────────────────────────────────
// GET /schools/config
// Public endpoint (no auth required) — returns school branding info
// Used by mobile/web apps to configure UI with school identity
// ─────────────────────────────────────────────────────────────────

router.get('/config', async (req, res) => {
  res.json({
    school: {
      name: school.name,
      motto: school.motto,
      address: school.address,
      region: school.region,
      district: school.district,
      phone: school.phone,
      email: school.email,
      logo: school.logo,
      headSignature: await signaturePath(),
    },
    payment: school.payment,
  });
});

// GET /schools/payment-info — how parents pay (public)
router.get('/payment-info', (req, res) => {
  res.json({ payment: school.payment });
});

// GET /schools/signature — head teacher's signature image (public, used on report cards)
router.get('/signature', async (req, res) => {
  try {
    const row = await getSetting(SIGNATURE_KEY);
    const file = row ? path.join(uploadDir, path.basename(row.value)) : DEFAULT_SIGNATURE;
    if (!fs.existsSync(file)) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=300');
    res.sendFile(file);
  } catch (err) {
    console.error('GET /schools/signature', err);
    res.status(500).end();
  }
});

const signatureUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
      cb(null, uploadDir);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase() || '.png';
      cb(null, `head-signature-${Date.now()}${ext}`);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(png|jpe?g|webp)$/.test(file.mimetype || '')) cb(null, true);
    else cb(new Error('Upload a PNG, JPG or WebP image'));
  },
});

// POST /schools/signature (admin) — multipart field "signature"
router.post('/signature', authenticate, authorize('ADMIN'), (req, res) => {
  signatureUpload.single('signature')(req, res, async (err) => {
    if (err) return res.status(400).json({ message: err.message });
    if (!req.file) return res.status(400).json({ message: 'No image uploaded' });
    try {
      await prisma.schoolSetting.upsert({
        where: { key: SIGNATURE_KEY },
        create: { key: SIGNATURE_KEY, value: req.file.filename },
        update: { value: req.file.filename },
      });
      res.json({ message: 'Signature updated', headSignature: await signaturePath() });
    } catch (e) {
      console.error('POST /schools/signature', e);
      res.status(500).json({ message: 'Failed to save signature' });
    }
  });
});

// DELETE /schools/signature (admin) — go back to the default signature
router.delete('/signature', authenticate, authorize('ADMIN'), async (req, res) => {
  try {
    await prisma.schoolSetting.deleteMany({ where: { key: SIGNATURE_KEY } });
    res.json({ message: 'Signature reset to default', headSignature: await signaturePath() });
  } catch (e) {
    console.error('DELETE /schools/signature', e);
    res.status(500).json({ message: 'Failed to reset signature' });
  }
});

module.exports = router;
