/**
 * School identity config — loaded from environment variables.
 * Change these in .env per deployment. Defaults are Deacons Academy's details.
 */
const school = {
  name:     process.env.SCHOOL_NAME     || 'Deacons Academy Foundation School of Excellence',
  motto:    process.env.SCHOOL_MOTTO    || '',
  address:  process.env.SCHOOL_ADDRESS  || 'GE-347-1750, Dome Pillar 2',
  region:   process.env.SCHOOL_REGION   || '',
  district: process.env.SCHOOL_DISTRICT || '',
  phone:    process.env.SCHOOL_PHONE    || '0201161031 | 050 877 0326',
  email:    process.env.SCHOOL_EMAIL    || 'info@deaconsacademygh.com',
  logo:     process.env.SCHOOL_LOGO     || '/logo.png',
};

/**
 * How parents pay fees. MoMo through the app is automatic (Moolre checkout, settled
 * to the school's bank account); bank transfer uses the account below.
 */
const payment = {
  bank: {
    accountName:   process.env.PAY_BANK_ACCOUNT_NAME   || 'DEACONS ACADEMY FOUNDATION SCHOOL OF EXCELLENCE',
    accountNumber: process.env.PAY_BANK_ACCOUNT_NUMBER || '1441000859100',
    bankName:      process.env.PAY_BANK_NAME           || 'ECOBANK',
    branch:        process.env.PAY_BANK_BRANCH         || 'WESTLANDS',
    reference:     process.env.PAY_BANK_REFERENCE      || "Child's name",
  },
  momo: {
    number:       process.env.PAY_MOMO_NUMBER        || '0594651837',
    merchantName: process.env.PAY_MOMO_MERCHANT_NAME || 'DEACONS ACADEMY FOUNDATION SCHOOL OF EXCELLENCE',
    merchantId:   process.env.PAY_MOMO_MERCHANT_ID   || '504112',
    reference:    process.env.PAY_MOMO_REFERENCE     || "Child's name",
  },
};

module.exports = school;
module.exports.payment = payment;
