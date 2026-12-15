import { createHash, sign } from 'node:crypto';
import { chirpVoices } from './src/chirp-narration.mjs';

globalThis[Symbol.for('courtordered.googleSynthesizer')] = true;

const tokenUrl = 'https://oauth2.googleapis.com/token';
const synthesizeUrl = 'https://texttospeech.googleapis.com/v1/text:synthesize';

export function configureChirpAudio(env, { waveNet = false } = {}) {
  if (!waveNet && env.ENABLE_GOOGLE_NARRATION !== 'true') return null;

  let credentials;
  try {
    credentials = JSON.parse(env.GOOGLE_TTS_SERVICE_ACCOUNT_JSON ?? '');
  } catch {
    throw new Error('Google narration requires service account JSON');
  }
  if (!credentials?.client_email || !credentials?.private_key || !credentials?.project_id) {
    throw new Error('Google narration requires a complete service account credential');
  }

  const cache = new Map();
  const pending = new Map();
  let cacheBytes = 0;
  let day = '';
  let requestedCharacters = 0;
  let access;
  let tokenRequest;
  const dailyLimit = Number(env.GOOGLE_TTS_DAILY_CHARACTER_LIMIT ?? 100000);
  const cacheLimit = waveNet ? 0 : 48 * 1024 * 1024;
  if (!Number.isSafeInteger(dailyLimit) || dailyLimit < 3000) {
    throw new Error('Google narration character limit must be an integer of at least 3000');
  }

  async function fetchToken() {
    const now = Math.floor(Date.now() / 1000);
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const header = encode({ alg: 'RS256', typ: 'JWT' });
    const claims = encode({
      iss: credentials.client_email, aud: tokenUrl,
      scope: 'https://www.googleapis.com/auth/cloud-platform', iat: now, exp: now + 3600
    });
    const unsigned = header + '.' + claims;
    const signature = sign('RSA-SHA256', Buffer.from(unsigned), credentials.private_key).toString('base64url');
    const response = await fetch(tokenUrl, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: unsigned + '.' + signature
      }),
      signal: AbortSignal.timeout(7000)
    });
    if (!response.ok) throw new Error('Google narration authorization failed');
    const data = await response.json();
    if (!data.access_token) throw new Error('Google narration returned no access token');
    access = { value: data.access_token, until: now + Number(data.expires_in ?? 3600) - 60 };
    return access.value;
  }

  async function token() {
    if (access?.until > Date.now() / 1000) return access.value;
    tokenRequest ??= fetchToken().finally(() => { tokenRequest = null; });
    return tokenRequest;
  }

  return async function synthesize(text, language, voice) {
    if (!(waveNet ? language === 'en' && voice === 'F' : chirpVoices.includes(voice) && ['en', 'es'].includes(language)) ||
        !text?.trim() || Buffer.byteLength(text) > 5000) throw new Error('Invalid voice or segment');
    const languageCode = language + '-US';
    const name = languageCode + (waveNet ? '-Wavenet-' : '-Chirp3-HD-') + voice;
    const key = createHash('sha256').update(name + '\n' + text).digest('hex');
    if (cache.has(key)) {
      const hit = cache.get(key);
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    if (pending.has(key)) return pending.get(key);
    const today = new Date().toISOString().slice(0, 10);
    if (day !== today) { day = today; requestedCharacters = 0; }
    if (pending.size >= 8 || requestedCharacters + text.length > dailyLimit) {
      throw new Error('Google narration request budget exceeded');
    }
    requestedCharacters += text.length;
    const job = (async () => {
      const response = await fetch(synthesizeUrl, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + await token(),
          'Content-Type': 'application/json',
          'x-goog-user-project': credentials.project_id
        },
        body: JSON.stringify({ input: { text }, voice: { name, languageCode }, audioConfig: { audioEncoding: 'MP3' } }),
        signal: AbortSignal.timeout(14000)
      });
      if (!response.ok) throw waveNet ? await waveNetRequestError(response) : new Error('Google narration synthesis failed');
      const { audioContent } = await response.json();
      if (!audioContent) throw new Error('Google narration returned no audio');
      const audio = Buffer.from(audioContent, 'base64');
      cache.set(key, audio);
      cacheBytes += audio.length;
      while (cacheBytes > cacheLimit) {
        const oldest = cache.keys().next().value;
        cacheBytes -= cache.get(oldest).length;
        cache.delete(oldest);
      }
      return audio;
    })().finally(() => pending.delete(key));
    pending.set(key, job);
    return job;
  };
}

// WaveNet batch retries only when status is set and the failure is transient.
// The body is not attached: quota and auth are flags, and the message stays generic.
async function waveNetRequestError(response) {
  let detail = '';
  try { detail = await response.text(); } catch { detail = ''; }
  const error = new Error('Google narration synthesis failed');
  error.status = response.status;
  const text = detail.toLowerCase();
  // A per-minute 429 still says "quota exceeded" and stays retryable. Hard quota
  // names a daily or monthly character cap. Billing blocks name BILLING_DISABLED,
  // "Quota project blocked", or billing-disabled text, on any status.
  error.quota = /billing account|characters per day|characters per month|daily limit|monthly limit/.test(text)
    || /quota project blocked|billing[_ -]?disabled|"reason"\s*:\s*"billing_disabled"/.test(text);
  error.auth = response.status === 401 || response.status === 403;
  return error;
}
