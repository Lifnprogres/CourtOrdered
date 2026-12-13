import crypto from 'node:crypto';

export const RESET_TTL_MS = 60 * 60 * 1000;

export function shouldExposeResetLink(env = process.env) {
  return env.PASSWORD_RESET_DEV_LINK === 'true' && env.NODE_ENV !== 'production' && env.DEMO !== 'false';
}

export function resetTokenHash(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

export function issuePasswordReset(db, userId, now = Date.now()) {
  db.passwordResets ??= {};
  for (const [hash, record] of Object.entries(db.passwordResets)) {
    if (record.userId === userId || record.used || record.expires <= now) delete db.passwordResets[hash];
  }
  const token = crypto.randomBytes(32).toString('hex');
  db.passwordResets[resetTokenHash(token)] = { userId, expires: now + RESET_TTL_MS, used: false };
  return token;
}

export function applyPasswordReset(db, token, password, hashPassword, now = Date.now()) {
  const invalid = 'This reset link is invalid or has expired. Request a new one.';
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return { ok: false, error: invalid };
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
    return { ok: false, error: 'Choose a password of 8–200 characters.' };
  }
  const key = resetTokenHash(token);
  const record = db.passwordResets?.[key];
  if (!record || record.used || record.expires <= now) return { ok: false, error: invalid };
  const user = db.users?.[record.userId];
  if (!user) return { ok: false, error: invalid };
  const salt = crypto.randomBytes(16).toString('hex');
  user.salt = salt;
  user.password = hashPassword(password, salt);
  delete db.passwordResets[key];
  if (db.sessions) {
    for (const [sessionToken, session] of Object.entries(db.sessions)) {
      if (session.user === user.id) delete db.sessions[sessionToken];
    }
  }
  return { ok: true, user };
}

export async function completePasswordReset(db, storage, token, password, hashPassword, now = Date.now()) {
  const result = applyPasswordReset(db, token, password, hashPassword, now);
  if (!result.ok) return result;
  await storage.deleteUserSessions(result.user.id);
  await storage.upsertProfile(result.user);
  return result;
}
