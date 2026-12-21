const { PrismaClient } = require('@prisma/client');

/**
 * Append pool settings if missing (helps remote DBs e.g. Render under concurrent /portal + /verify).
 * Override with DATABASE_URL query params if you prefer.
 */
function resolvedDatabaseUrl() {
  const urlString = process.env.DATABASE_URL;
  if (!urlString) return undefined;
  try {
    const u = new URL(urlString);
    if (!u.searchParams.has('connection_limit')) {
      u.searchParams.set(
        'connection_limit',
        process.env.DATABASE_CONNECTION_LIMIT || '15'
      );
    }
    if (!u.searchParams.has('pool_timeout')) {
      u.searchParams.set('pool_timeout', process.env.DATABASE_POOL_TIMEOUT || '20');
    }
    return u.toString();
  } catch {
    return urlString;
  }
}

const baseClient = new PrismaClient({
  datasources: {
    db: { url: resolvedDatabaseUrl() },
  },
  log:
    process.env.NODE_ENV === 'development'
      ? ['error', 'warn']
      : ['error'],
});

// ─── Second class teacher support ────────────────────────────────────────────
// A class can have a class teacher and an assistant class teacher with the same
// rights. Every teacher query that asks for `classTeacherOf` also gets the
// assistant relation, and `classTeacherOf` falls back to it, so existing
// "is this my class?" checks work for both teachers without changes.

function rewriteClassTeacherWhere(where) {
  if (!where || typeof where !== 'object' || Array.isArray(where)) return where;
  const out = { ...where };
  for (const k of ['AND', 'OR', 'NOT']) {
    if (Array.isArray(out[k])) out[k] = out[k].map(rewriteClassTeacherWhere);
    else if (out[k] && typeof out[k] === 'object') out[k] = rewriteClassTeacherWhere(out[k]);
  }
  if (Object.prototype.hasOwnProperty.call(out, 'classTeacherOf') && !('assistantClassTeacherOf' in out)) {
    const cond = out.classTeacherOf;
    delete out.classTeacherOf;
    const isNone = cond === null || (cond && typeof cond === 'object' && cond.is === null);
    const extra = isNone
      ? { AND: [{ classTeacherOf: cond }, { assistantClassTeacherOf: cond }] }
      : { OR: [{ classTeacherOf: cond }, { assistantClassTeacherOf: cond }] };
    const and = out.AND ? (Array.isArray(out.AND) ? out.AND : [out.AND]) : [];
    out.AND = [...and, extra];
  }
  return out;
}

function addAssistantSelection(args) {
  for (const key of ['include', 'select']) {
    const sel = args?.[key];
    if (sel && sel.classTeacherOf && !sel.assistantClassTeacherOf) {
      sel.assistantClassTeacherOf = sel.classTeacherOf;
    }
  }
}

function mergeAssistant(row) {
  if (row && typeof row === 'object' && 'assistantClassTeacherOf' in row) {
    row.isAssistantClassTeacher = !row.classTeacherOf && Boolean(row.assistantClassTeacherOf);
    if (!row.classTeacherOf && row.assistantClassTeacherOf) row.classTeacherOf = row.assistantClassTeacherOf;
  }
  return row;
}

const prisma = baseClient.$extends({
  query: {
    teacher: {
      async $allOperations({ args, query }) {
        if (args && typeof args === 'object') {
          if (args.where) args.where = rewriteClassTeacherWhere(args.where);
          addAssistantSelection(args);
        }
        const result = await query(args);
        if (Array.isArray(result)) result.forEach(mergeAssistant);
        else mergeAssistant(result);
        return result;
      },
    },
  },
});


// Graceful shutdown
process.on('beforeExit', async () => {
  await baseClient.$disconnect();
});

module.exports = prisma;
