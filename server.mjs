import { availableTrialWaveNet, narrationLengthAllowed, respondOrderAudio, respondTrialWaveNet, runWaveNetBatch, runWaveNetMigrate, runWaveNetStatus, wavenetCap } from './wavenet-batch.mjs';
import { createAudioStore } from './audio-store.mjs';
import { chirpPreview, chirpVoices, narrationSegments } from './src/chirp-narration.mjs';
import { localizeLesson } from './src/lesson-language.mjs';
import { configurePayPal } from './paypal-checkout.mjs';
import { courseForSave } from './admin-read.mjs';
import { validateDraft, insertDrafts, validateHourlyQuiz } from './course-drafts.mjs';
import { applyRevisionToMap, courseReviseImmediate, dropsLiveLessons, prepareCourseRevision, storedCourse } from './course-library.mjs';
import { googleAuthEnabled, googleRequestSkipsState, mountGoogleAuth } from './google-auth.mjs';
import { checkoutCourseTitle, coursePriceCents } from './src/pricing.mjs';
import { isSellable, orderCanIssue, regulatedDisplayLabel, regulatedTopicSet } from './src/eligibility.mjs';
import { blockedCourseLine, courseStateDecision, normalizeCounty, normalizeStateCode, parseCourtOrder, publicAvailability, suggestStateFromHeaders, writeCourseStateRule } from './src/course-state-gate.mjs';
import { applyCourseStateBlock, customerComingSoon, customerCourseStateBlock, customerDuplicatePayment, flagWaitingDuplicates, holdStatelessPayment, keepLaterPayment, logCourseStateRefundNeeded, logWithdrawnRefundNeeded, paidSibling, paymentAccessDenied, paymentIntentReference, recordBlockedPayment, recordDuplicatePayment, recordRefundSent, reusableOrders, stillPayable, UNCLEAR_UNPAID_ORDERS, unpaidSaleWithdrawn, withdrawUnsellableOpenOrders, WITHDRAWN_SALE_REASON, zelleReferenceTaken } from './src/course-state-enforcement.mjs';
import { isWithdrawnCourse } from './src/unsellable-courses.mjs';
import { buildCertificate, certificateDate, publicCertificate, storedCaseNumber } from './src/certificate-public.mjs';
import { readCertificateId } from './src/certificate-id.mjs';
import { normalizeCaseNumber } from './src/case-number.mjs';
import { prepareRefundUpload } from './refund-upload.mjs';
import { completePasswordReset, issuePasswordReset, shouldExposeResetLink } from './password-reset.mjs';
import { mountLockFreeAuth, originRejected } from './session-auth.mjs';
import { clientAddress, trustProxySetting } from './src/client-address.mjs';
import { applySecurityHeaders, contentSecurityPolicy, STRICT_TRANSPORT_SECURITY } from './src/security-headers.mjs';
import { clarityAllowedDocument, clarityDocumentTags, clarityEnabled, clarityProjectId, requestSearch } from './src/clarity.mjs';
import { stripeReturnUrls } from './src/storefront-return.mjs';
import { trailingSlashLocation } from './src/trailing-slash.mjs';
import { configureEmail } from './email.mjs';
import { apiErrorLogFields, handleApiError, requestLogPath } from './api-error.mjs';
import { observeApiDuration } from './identity-log.mjs';
import { createClientErrorHandler } from './client-error.mjs';
import { alertsConfigured, createErrorAlerter, errorAlertsEnabled, parseAlertRecipients, alertRecipientWarning, setErrorAlerter } from './error-alert.mjs';
import { handleServerError, testServerError, withAlertFlag, withTestHooks } from './server-error.mjs';
import { localeFromPath, siblingUrl } from './src/site-routes.mjs';
import { maintenanceAssetPath, renderStatusPage, statusLocale } from './src/status-pages.mjs';
import { catalogOutageEnabled, maintenanceEnabled, testHooksEnabled } from './src/runtime-flags.mjs';
import { createCatalogCache } from './catalog-cache.mjs';
import { isRawUuid, isUnsellableCourseUuid, plannedTitleEs, publicPlannedStub } from './src/catalog-display.mjs';
import { lessonRequiredSeconds as required, orderCompleted as completed, publicOrderSummary, publicRefund } from './order-progress.mjs';
import { classifyDocument, injectDocument, renderRobots, renderSitemap } from './src/public-seo.mjs';
import { retiredLocation } from './src/retired-paths.mjs';
import { renderLlmsFullTxt, renderLlmsTxt } from './src/llms-txt.mjs';
import { mountHashedAssets } from './static-assets.mjs';
import { refundEvidenceSource } from './admin-read.mjs';
import { createStorage, readsWithoutState } from './storage.mjs';
import { mountSupport, publicSupportList } from './support.mjs';
import express from 'express';import Stripe from 'stripe';import crypto from 'node:crypto';import fs from 'node:fs';import path from 'node:path';
const app=express(),demo=process.env.DEMO!=='false',base=process.env.BASE_URL||'http://localhost:3001',file=process.env.DATA_FILE||'data/db.json',stripe=process.env.STRIPE_SECRET_KEY?new Stripe(process.env.STRIPE_SECRET_KEY,{timeout:10000,maxNetworkRetries:0}):null;
const paypal=configurePayPal(process.env);
const chirp = process.env.ENABLE_GOOGLE_NARRATION === 'true'
  ? (await import('./chirp-audio.mjs')).configureChirpAudio(process.env)
  : null;
const seed=JSON.parse(fs.readFileSync('src/course.json'));
const command=process.argv[2];
const storage=await createStorage(file,{users:{},sessions:{},courses:{[seed.id]:{...seed,demo:true,published:true}},orders:{},supportThreads:{}},command);
if (!storage) process.exit(0);
let audioStore;
try {
  audioStore = createAudioStore(process.env, { pool: storage.pool, readPool: storage.readPool || storage.pool });
} catch (error) {
  console.error(error.message);
  await storage.close?.();
  process.exit(1);
}
const {db,save}=storage;
if(command==='admin'){
  const email=String(process.env.ADMIN_EMAIL||'').trim().toLowerCase();
  try {
    let granted;
    await storage.change(async snapshot=>{
      const user=Object.values(snapshot.users).find(user=>user.email===email);
      if(!email||!user) throw new Error('Register the administrator account first');
      user.admin=true;
      granted=user;
      await storage.upsertProfile(granted);
    });
    console.log('Administrator granted');
  } finally {
    await storage.close?.();
  }
  process.exit(0);
}
const mailer=configureEmail(storage,base);
let errorAlertLogged = false;
const alertRecipients = parseAlertRecipients(process.env.ERROR_ALERT_TO, () => console.error(alertRecipientWarning));
function queueErrorAlert(message) {
  if (!alertsConfigured() || typeof storage.enqueueDetachedEmail !== 'function') return false;
  const from = process.env.EMAIL_FROM.trim();
  return Promise.all(alertRecipients.map(to => storage.enqueueDetachedEmail({
    id: crypto.randomUUID(),
    from,
    to,
    subject: message.subject,
    text: message.text,
    html: message.html,
    attempts: 0,
    next: Date.now(),
  }))).catch(() => {
    if (errorAlertLogged) return;
    errorAlertLogged = true;
    console.error('Error alert skipped');
  });
}
const errorAlerter = createErrorAlerter({ send: queueErrorAlert, enabled: () => errorAlertsEnabled() });
setErrorAlerter(errorAlerter);
const uid=()=>crypto.randomUUID();const hash=(p,s)=>crypto.scryptSync(p,s,64).toString('hex');const err=(res,msg,status=400)=>res.status(status).json({error:msg});const publicQuiz=quiz=>quiz?.map(({question,options})=>({question,options}));const publicCourse=c=>({id:c.id,title:regulatedDisplayLabel(c.title),titleEs:c.titleEs,hours:c.hours,category:regulatedDisplayLabel(c.category),demo:c.demo,description:c.description||'Read or listen, then complete knowledge checkpoints.',lessons:c.lessons.map(({correct,es,quiz,...l})=>({...l,quiz:publicQuiz(quiz),es:es?{title:es.title,text:es.text,narrationScript:es.narrationScript,question:es.question,options:es.options,quiz:publicQuiz(es.quiz)}:undefined}))});/* ENABLE_ZELLE=true with ZELLE_RECIPIENT keeps existing Zelle orders, the 10% discount on those orders, and admin confirmation. ENABLE_ZELLE_CHECKOUT=true is also required to show Zelle checkout, discount copy, and to create new Zelle orders. Unset or any value other than 'true' hides new Zelle checkout. */
const zelleEnabled=process.env.ENABLE_ZELLE==='true'&&Boolean(process.env.ZELLE_RECIPIENT?.trim());const zelleCheckoutEnabled=zelleEnabled&&process.env.ENABLE_ZELLE_CHECKOUT==='true';const cardEnabled=Boolean(stripe&&process.env.STRIPE_WEBHOOK_SECRET?.trim())&&process.env.ENABLE_STRIPE==='true';const policy='2026-11-29-v2';const planned=JSON.parse(fs.readFileSync('src/catalog.json'));const regulated=regulatedTopicSet(planned);
const certificateOptions=()=>({certificatesEnabled:process.env.ENABLE_OFFICIAL_CERTIFICATES==='true',approvedIds:new Set((process.env.APPROVED_CERTIFICATE_COURSES||'').split(',').map(id=>id.trim()).filter(Boolean)),regulated,demo});
const sellable=c=>isSellable(c,{...certificateOptions(),salesEnabled:process.env.ENABLE_SALES==='true',paymentReady:Boolean(zelleCheckoutEnabled||cardEnabled||paypal)});
if (command === 'db:migrate-courses') {
  const { runCourseMigration } = await import('./course-migrate.mjs');
  let exitCode = 1;
  try {
    exitCode = await runCourseMigration(storage.pool, {
      dryRun: process.argv.includes('--check') || process.argv.includes('--dry-run'),
      rollback: process.argv.includes('--rollback'),
      help: process.argv.includes('--help'),
    });
  } catch (error) {
    console.error(JSON.stringify({ event: 'failed', message: 'migration failed' }));
    exitCode = 1;
  } finally {
    await storage.close?.();
  }
  process.exit(exitCode || 0);
}
if (command === 'wavenet' || command === 'wavenet-status' || command === 'wavenet-migrate') {
  let exitCode = 0;
  try {
    if (command === 'wavenet-status') await runWaveNetStatus(storage, audioStore);
    else if (command === 'wavenet-migrate') await runWaveNetMigrate(storage, audioStore, {
      dryRun: process.argv.includes('--dry-run'),
      toDb: process.argv.includes('--to-db'),
      check: process.argv.includes('--check'),
    });
    else {
      const cap = wavenetCap(process.argv[3] ?? 0);
      const [target = 'courses', ...courseIds] = process.argv.slice(4);
      if (!['demo', 'courses'].includes(target) || (target === 'demo' && courseIds.length) ||
          (target === 'courses' && cap > 0 && !courseIds.length)) {
        throw new Error('Select the demo or specify the completed course IDs');
      }
      const result = await runWaveNetBatch(storage, course => sellable(course) && !course.demo &&
        narrationLengthAllowed(course.hours) && (!courseIds.length || courseIds.includes(course.id)),
      cap, target === 'demo' ? seed : undefined, { store: audioStore, requested: courseIds });
      if (result?.ok === false) exitCode = 1;
    }
  } finally {
    await storage.close?.();
  }
  process.exit(exitCode);
}
app.disable('x-powered-by');app.set('trust proxy', trustProxySetting());
app.use((req, res, next) => {
  const hostname = String(req.headers.host || '').trim().replace(/:\d+$/, '').toLowerCase();
  if (hostname === 'www.courtordered.me') {
    const raw = req.originalUrl?.startsWith('/') ? req.originalUrl : '/';
    const target = raw.startsWith('//') ? '/' : raw;
    res.set('Strict-Transport-Security', STRICT_TRANSPORT_SECURITY);
    res.redirect(301, 'https://courtordered.me' + target);
    return;
  }
  next();
});
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const queryAt = req.originalUrl.indexOf('?');
  const location = retiredLocation(req.path, queryAt === -1 ? '' : req.originalUrl.slice(queryAt));
  if (!location) return next();
  res.redirect(301, location);
});
let slashRedirect = async () => null;
app.use(async (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  try {
    const location = await slashRedirect(req);
    if (!location || !location.startsWith('/') || location.startsWith('//') || location.includes('\\')) return next();
    res.redirect(301, location);
  } catch (error) {
    next(error);
  }
});
app.use((req,res,next)=>{applySecurityHeaders(req,res);next()});
app.use(observeApiDuration);
const clientErrorHandler = createClientErrorHandler({
  onAccepted(report) {
    return errorAlerter.notify({ source: 'client', code: report.code, route: report.route, refId: report.refId, timestamp: report.timestamp });
  },
});
app.use((req, res, next) => {
  // Maintenance blocks every non-health API route, including Stripe webhooks and admin calls.
  // Stripe retries webhooks on its own. Letting signed webhooks or admin routes through is a future option.
  if (!maintenanceEnabled()) return next();
  const urlPath = requestLogPath(req);
  if ((req.method === 'GET' || req.method === 'HEAD') && urlPath === '/api/health') return next();
  if (maintenanceAssetPath(urlPath)) return next();
  res.set('Cache-Control', 'no-store');
  res.set('Retry-After', '300');
  if (urlPath === '/api' || urlPath.startsWith('/api/')) {
    return res.status(503).json({ error: 'Service temporarily under maintenance', maintenance: true });
  }
  const locale = statusLocale(urlPath);
  return res.status(503).type('html').send(withAlertFlag(renderStatusPage({ kind: 'maintenance', locale, path: urlPath, alerts: alertsConfigured() }), alertsConfigured()));
});
const revisionPath = '/admin/course/revise';
app.use('/api', (req, res, next) => {
  if (req.method === 'POST' && (req.path === revisionPath || req.path === '/client-error' || /^\/order\/[^/]+\/refund$/.test(req.path))) return next();
  const parse = req.path === '/webhook' ? express.raw({type:'application/json'}) : express.json({limit:'2mb'});
  return parse(req, res, next);
});
const publicCatalog = courses => [...Object.values(courses).filter(c=>c.published&&(demo||!c.demo)&&!isRawUuid(c.id)).map(c=>({id:c.id,title:regulatedDisplayLabel(c.title),titleEs:c.titleEs,hours:c.hours,category:regulatedDisplayLabel(c.category),demo:c.demo,description:c.description,sellable:sellable(c),priceCents:c.priceCents??c.hours*100,icon:c.icon,color:c.color,cardEnabled,zelleEnabled:zelleCheckoutEnabled,paypalEnabled:Boolean(paypal)})).filter(c=>!isUnsellableCourseUuid(c.id,c.sellable)),...planned.filter(p=>!courses['plan-'+p.id]?.published).map(p=>publicPlannedStub(p,{titleEs:plannedTitleEs(p)}))];
const catalogCache = createCatalogCache({
  load: async () => {
    if (catalogOutageEnabled()) throw new Error('Catalog unavailable');
    return publicCatalog(await storage.readCatalog());
  },
});

function loadPublicCatalog() {
  return catalogCache.loadPublicCatalog();
}

function refreshCatalogCache() {
  const apply = () => {
    void storage.readCatalog().then(courses => {
      try {
        catalogCache.replace(publicCatalog(courses));
      } catch (error) {
        console.error('Catalog cache refresh failed', apiErrorLogFields(error));
      }
    }).catch(error => {
      console.error('Catalog cache refresh failed', apiErrorLogFields(error));
    });
  };
  if (storage.deferUntilCommit?.(apply)) return;
  apply();
}

app.get('/api/catalog', async (req, res, next) => {
  try {
    res.json(await loadPublicCatalog());
  } catch (error) {
    next(error);
  }
});
app.get('/api/auth/providers', (_req, res) => {
  res.json({ google: googleAuthEnabled(base) });
});
app.get('/api/health', (_req, res) => {
  if (maintenanceEnabled()) return res.json({ ok: true, maintenance: true });
  res.json({ ok: true });
});
app.post('/api/client-error', (req, res) => {
  express.json({ limit: '2kb' })(req, res, error => {
    if (error) {
      const status = Number(error.status || error.statusCode) === 413 ? 413 : 400;
      res.set('Cache-Control', 'no-store');
      return res.status(status).json({ error: status === 413 ? 'Payload too large' : 'Invalid request body' });
    }
    return clientErrorHandler(req, res);
  });
});
if (testHooksEnabled()) {
  app.get('/api/__test/error', (req, res, next) => handleServerError(testServerError(), req, res, next));
}
app.get('/api/me', async (req, res, next) => {
  try {
    const token = (req.headers.cookie || '').match(/(?:^|; )co=([a-f0-9]{64})(?:;|$)/)?.[1];
    res.json(await storage.readIdentity(token));
  } catch (error) {
    next(error);
  }
});
const attempts=new Map();const caseAttempts=new Map();setInterval(()=>{const cutoff=Date.now()-60000;for(const bucket of [attempts,caseAttempts]){for(const [key,value] of bucket){if(value.t<cutoff)bucket.delete(key)}}},60000).unref();function limitWrites(bucket,req,res,next){const k=clientAddress(req);const a=bucket.get(k)||{n:0,t:Date.now()};if(Date.now()-a.t>60000){a.n=0;a.t=Date.now()}a.n++;bucket.set(k,a);if(a.n>12)return err(res,'Try again in one minute',429);next()}function throttle(req,res,next){limitWrites(attempts,req,res,next)}function caseThrottle(req,res,next){limitWrites(caseAttempts,req,res,next)}
const parseRefundBody = (req, res) => new Promise((resolve, reject) => {
  express.json({ limit: '16mb' })(req, res, error => error ? reject(error) : resolve(req.body));
});
app.use('/api', (req, res, next) => {
  if (req.method !== 'POST' || !/^\/order\/[^/]+\/refund$/.test(req.path)) return next();
  prepareRefundUpload({
    req, res, throttle, err, base, demo,
    allowedOrigins: (process.env.ALLOWED_ORIGINS || '').split(',').map(item => item.trim()).filter(Boolean),
    readSnapshot: storage.readUnlocked.bind(storage),
    saveEvidence: record => storage.putEvidence(record),
    getSession: token => storage.getSession(token),
    parseBody: parseRefundBody,
  }).then(ready => { if (ready && !res.headersSent) next(); }).catch(next);
});
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '').split(',').map(item => item.trim()).filter(Boolean);
const { issueLogin } = mountLockFreeAuth(app, {
  storage, throttle, err, base, demo, hashPassword: hash, allowedOrigins,
});

function sessionToken(req) {
  return (req.headers.cookie || '').match(/(?:^|; )co=([a-f0-9]{64})(?:;|$)/)?.[1];
}

async function signedInAccount(req, res) {
  if (originRejected(req, { base, demo, allowedOrigins })) {
    err(res, 'Origin not allowed', 403);
    return null;
  }
  const account = await storage.readAccount(sessionToken(req));
  if (!account) {
    err(res, 'Sign in first', 401);
    return null;
  }
  return account;
}

app.get('/api/orders', async (req, res, next) => {
  try {
    const account = await signedInAccount(req, res);
    if (!account) return;
    res.json((await storage.readOrdersForUser(account.id)).map(publicOrderSummary));
  } catch (error) {
    next(error);
  }
});
app.get('/api/support', async (req, res, next) => {
  try {
    const account = await signedInAccount(req, res);
    if (!account) return;
    res.json(publicSupportList(await storage.readSupportForUser(account.id)));
  } catch (error) {
    next(error);
  }
});
app.get('/api/order/:id', async (req, res, next) => {
  try {
    const account = await signedInAccount(req, res);
    if (!account) return;
    const order = await storage.readOrderForUser(req.params.id, account.id);
    if (!order) return err(res, 'Order not found', 404);
    res.json(state(order, account));
  } catch (error) {
    next(error);
  }
});
app.post('/api/order/:id/tick', async (req, res, next) => {
  try {
    const account = await signedInAccount(req, res);
    if (!account) return;
    const order = await storage.tickOrder(req.params.id, account.id, req.body);
    if (!order) return err(res, 'Order not found', 404);
    res.json(state(order, account));
  } catch (error) {
    next(error);
  }
});
async function holdBlockedPayment(order, payment) {
  if (!order || order.paid === true) return false;
  // Already flagged for a refund: it stays flagged, and a different payment is kept beside the first one.
  if (order.refundNeeded === true) {
    if (keepLaterPayment(order, payment)) save();
    return true;
  }
  const withdrawn = unpaidSaleWithdrawn(order);
  const rules = withdrawn ? [] : await storage.listCourseStateRules();
  if (!withdrawn && !paymentAccessDenied(order, rules)) {
    if (!paidSibling(db.orders, order)) return false;
    if (recordDuplicatePayment(order, payment)) save();
    return true;
  }
  const recorded = recordBlockedPayment(order, withdrawn ? { ...payment, cancelReason: WITHDRAWN_SALE_REASON } : payment);
  if (recorded.changed) {
    save();
    if (order.cancelReason === WITHDRAWN_SALE_REASON) logWithdrawnRefundNeeded(order);
    else logCourseStateRefundNeeded(order);
  }
  return true;
}
if(storage.middleware) app.use('/api',storage.middleware);
app.post('/api/webhook', async (req, res) => {
  try {
    const event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
    if (['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)) {
      const session = event.data.object;
      const order = db.orders[session.metadata?.order];
      if (order && order.method === 'stripe' && session.id === order.checkout && session.payment_status === 'paid' && session.amount_total === order.amount && session.currency === 'usd') {
        const payment = {
          method: 'stripe',
          reference: paymentIntentReference(session),
          sessionId: session.id,
          amount: session.amount_total,
        };
        const held = await holdBlockedPayment(order, payment);
        if (!held && holdStatelessPayment(order, payment)) save();
        else if (!held && !order.heldPayment) {
          if (!order.paid) await mailer.enqueue('payment', db.users[order.user]?.email,undefined,order.locale);
          order.paid = true;
          order.paidAt ??= new Date().toISOString();
          flagWaitingDuplicates(db.orders, order);
          save();
        }
      }
    }
    res.sendStatus(200);
  } catch {
    res.sendStatus(400);
  }
});app.use('/api',async(req,res,next)=>{if(originRejected(req,{base,demo,allowedOrigins}))return err(res,'Origin not allowed',403);const token=(req.headers.cookie||'').match(/(?:^|; )co=([a-f0-9]{64})(?:;|$)/)?.[1];req.token=token;if(readsWithoutState(req)||googleRequestSkipsState(req)){req.user=null;return next()}try{req.user=await storage.resolveUser(token);next()}catch(error){next(error)}});
mountGoogleAuth(app, { base, storage, throttle });
app.post('/api/register',throttle,async(req,res,next)=>{try{const {name,email,password}=req.body;const e=String(email||'').trim().toLowerCase();if(!String(name||'').trim()||!/^\S+@\S+\.\S+$/.test(e)||typeof password!=='string'||password.length<8||password.length>200)return err(res,'Name, valid email and password of 8–200 characters required');if(Object.values(db.users).some(u=>u.email===e))return err(res,'Account already exists');const salt=crypto.randomBytes(16).toString('hex'),u={id:uid(),name:String(name).trim().slice(0,120),email:e,salt,password:hash(password,salt),admin:false};db.users[u.id]=u;await mailer.enqueue('welcome',u.email,undefined,req.body.locale);save();await issueLogin(req,res,u)}catch(error){if(!res.headersSent)next(error)}});const resetMessage = emailOn => emailOn
  ? 'If an account exists for that email, we sent password reset instructions. The link expires in one hour and can be used once.'
  : 'If an account exists for that email, password reset email is not configured on this server, so no message was sent. Contact support@courtordered.me if you need help signing in.';
app.post('/api/password/forgot', throttle, (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const emailOn = process.env.ENABLE_EMAIL === 'true';
  const message = resetMessage(emailOn);
  const response = { ok: true, message };
  const user = /^\S+@\S+\.\S+$/.test(email) ? Object.values(db.users).find(item => item.email === email) : null;
  if (!user) return res.json(response);
  const token = issuePasswordReset(db, user.id);
  const locale = req.body?.locale === 'es' ? 'es' : 'en';
  const resetPath = siblingUrl('/reset-password', '?token=' + token, '', locale);
  save();
  if (!emailOn && shouldExposeResetLink()) response.resetPath = resetPath;
  res.json(response);
  if (emailOn) void mailer.sendPasswordReset(user.email, base + resetPath, locale);
});
app.post('/api/password/reset', throttle, async (req, res, next) => {
  try {
    const result = await completePasswordReset(db, storage, req.body?.token, req.body?.password, hash);
    if (!result.ok) return err(res, result.error);
    save();
    res.json({ ok: true, message: 'Your password was updated. Sign in with your new password.' });
  } catch (error) {
    if (!res.headersSent) next(error);
  }
});
app.get('/api/verify/:id',(req,res)=>{const certId=readCertificateId(req.params.id);const o=Object.values(db.orders).find(o=>o.cert?.id===certId);if(!o)return err(res,'Certificate not found',404);res.json(publicCertificate(o.cert))});app.get('/api/narration/voices', async (req, res, next) => {
  const index = req.query.trial === undefined ? -1 : Number(req.query.trial);
  if (!Number.isInteger(index) || index < 0 || !seed.lessons[index]) return res.json({ chirp: Boolean(chirp) });
  try {
    const googleFemale = await availableTrialWaveNet(audioStore, seed.lessons, index);
    return res.json({ chirp: Boolean(chirp), googleFemale });
  } catch (error) {
    next(error);
  }
});

async function serveChirp(req,res,source){
  const language=req.query.lang==='es'?'es':'en';
  const voice=req.params.voice;
  const preview=req.params.segment==='preview';
  const lesson=source && localizeLesson(source,language);
  const index=Number(req.params.segment);
  if(!chirp||!lesson||!chirpVoices.includes(voice)||(!preview&&(!Number.isInteger(index)||index<0))){
    return err(res,'Narration unavailable',404);
  }
  if(!preview&&language==='es'&&lesson.language!=='es')return err(res,'Narration unavailable',404);
  const transcript=lesson.narrationScript?.trim()||lesson.text||'';
  const text=preview?chirpPreview[language]:narrationSegments(transcript)[index]?.text;
  if(!text?.trim())return err(res,'Narration unavailable',404);
  try{
    res.type('audio/mpeg').send(await chirp(text,language,voice));
  }catch{
    res.sendStatus(503);
  }
}

app.get('/api/trial/chirp/:index/:voice/:segment',(req,res)=>{
  const index=Number(req.params.index);
  const lesson=Number.isInteger(index)&&index>=0?seed.lessons[index]:null;
  return serveChirp(req,res,lesson);
});
app.get('/api/trial/audio/:index/googleFemale', (req, res, next) => respondTrialWaveNet(req, res, next, { lessons: seed.lessons, store: audioStore }));
app.get('/api/trial/audio/:index/:voice',(req,res)=>{const i=Number(req.params.index),g=req.params.voice;if(!Number.isInteger(i)||i<0||!['female','male'].includes(g))return err(res,'Audio unavailable',404);const lesson=seed.lessons[i];const f=(req.query.lang==='es'?lesson?.es:lesson)?.narration?.[g];if(typeof f!=='string'||!/^[a-zA-Z0-9_-]+\.(mp3|m4a|wav)$/.test(f))return err(res,'Audio unavailable',404);const root=path.resolve('demo-audio');if(!fs.existsSync(path.join(root,f)))return err(res,'Audio file missing',404);res.sendFile(f,{root});});app.use('/api',(req,res,next)=>req.user?next():err(res,'Sign in first',401));
function newOrderReference(orders) {
  const used = new Set(Object.values(orders).map(order => order.paymentCode ?? order.reference));
  for (let attempt = 0; attempt < 32; attempt++) {
    const reference = crypto.randomBytes(3).toString('hex').toUpperCase();
    if (!used.has(reference)) return reference;
  }
  throw new Error('Could not allocate a unique order reference');
}

async function rememberCourtOrder(req, parsed) {
  const user = db.users?.[req.user.id];
  // Keep the declaration when the course is blocked. The customer did state it,
  // and the catalog uses it to hide that course on the next view.
  if (user) {
    user.courtOrderState = parsed.state;
    if (parsed.county) user.courtOrderCounty = parsed.county;
    else delete user.courtOrderCounty;
    save();
  }
  await storage.saveCourtOrderProfile(req.user.id, parsed);
}

async function enforceCourtOrder(req, res, courseId) {
  const parsed = parseCourtOrder(req.body?.courtOrder);
  if (!parsed.ok) {
    err(res, 'court_order_state_required');
    return null;
  }
  await rememberCourtOrder(req, parsed);
  const decision = courseStateDecision(await storage.listCourseStateRules(), courseId, parsed.state);
  if (decision.blocked) {
    err(res, 'course_state_blocked', 403);
    return null;
  }
  return parsed;
}
app.get('/api/course-availability', async (req, res, next) => {
  try {
    const rules = await storage.listCourseStateRules();
    const requested = normalizeStateCode(typeof req.query.state === 'string' ? req.query.state : '');
    const accountState = normalizeStateCode(req.user?.courtOrderState);
    res.set('Cache-Control', 'no-store');
    res.json(publicAvailability(rules, {
      state: requested || accountState,
      county: requested ? null : normalizeCounty(req.user?.courtOrderCounty),
      suggestedState: suggestStateFromHeaders(req.headers),
    }));
  } catch (error) {
    next(error);
  }
});
// A card order has at most one open Stripe page. Return the open page, or close it before opening another.
const openingCard=new Set();
// These calls run while the store is locked, and other buyers wait at most 5 seconds for it.
// Give one card or PayPal checkout 4 seconds in total, so a slow provider cannot refuse someone else.
// The limit is enforced here as well as in the provider's client, whose own timeout can run over.
const cardCallMs=1500,cardCheckoutMs=4000;
async function beforeDeadline(call,ms){
  if(ms<=0)throw new Error('Payment provider ran out of time');
  let timer;
  try{return await Promise.race([call({timeout:ms}),new Promise((_,no)=>{timer=setTimeout(()=>no(new Error('Payment provider ran out of time')),ms)})])}
  finally{clearTimeout(timer)}
}
async function openCardCheckout(o,c,locale,changes={}){
  if(openingCard.has(o.id))return{id:o.id};
  openingCard.add(o.id);const started=Date.now(),left=()=>cardCheckoutMs-(Date.now()-started);
  try{
    const next={amount:o.amount,locale:locale==='es'?'es':'en',...changes};
    if(o.checkout){
      const page=await beforeDeadline(limit=>stripe.checkout.sessions.retrieve(o.checkout,{},limit),Math.min(cardCallMs,left()));
      // A completed page means the payment notice is on its way. Never open a second page for it.
      if(page.status!=='open'&&page.status!=='expired')return{id:o.id};
      if(page.status==='open'){
        if(page.url&&next.amount===o.amount&&next.locale===o.locale){Object.assign(o,next);save();return{url:page.url}}
        try{await beforeDeadline(limit=>stripe.checkout.sessions.expire(o.checkout,{},limit),Math.min(cardCallMs,left()))}catch{return{id:o.id}}
      }
    }
    Object.assign(o,next);
    const page={mode:'payment',line_items:[{price_data:{currency:'usd',product_data:{name:checkoutCourseTitle(c,locale)},unit_amount:o.amount},quantity:1}],metadata:{order:o.id},success_url:stripeReturnUrls(base,locale,{orderId:o.id,courseId:c.id}).success_url,cancel_url:stripeReturnUrls(base,locale,{orderId:o.id,courseId:c.id}).cancel_url};
    // Same order, same previous page, same content: Stripe returns the same page, even to another server or after a failed save.
    const idempotencyKey=crypto.createHash('sha256').update(JSON.stringify([o.checkout||null,page])).digest('hex');
    const s=await beforeDeadline(limit=>stripe.checkout.sessions.create(page,{idempotencyKey,...limit}),left());
    o.checkout=s.id;save();return{url:s.url};
  }finally{openingCard.delete(o.id)}
}
const unpaidCardOrder=o=>o.method==='stripe'&&!o.paid&&!o.cancelReason&&o.status!=='cancelled';
const acceptanceRecord=(req,courtOrder)=>({legalName:String(req.body.acceptance.legalName).trim().slice(0,120),city:String(req.body.acceptance.city).trim().slice(0,120),state:courtOrder.state,authority:String(req.body.acceptance.authority).slice(0,200),date:String(req.body.acceptance.date).slice(0,10),confirmed:true,policy,recordedAt:new Date().toISOString()});
// Without Postgres no row lock keeps two purchases by one buyer apart, so run them one after the other.
const buying=new Map();
const oneBuyAtATime=buy=>storage.middleware?buy:(req,res)=>{
  const turn=(buying.get(req.user.id)||Promise.resolve()).then(()=>buy(req,res)).finally(()=>{if(buying.get(req.user.id)===turn)buying.delete(req.user.id)});
  buying.set(req.user.id,turn);
  return turn;
};
const acceptanceMissing=a=>a?.confirmed!==true||!String(a?.legalName||'').trim()||!String(a?.city||'').trim()||!String(a?.authority||'').trim()||!a?.date||a.date>new Date().toISOString().slice(0,10);
// The money for this order is already here. Save the declared state, then open the course or flag the refund.
// The course on the order is the one that was paid for, so this works even if that course has since left the catalog.
async function finishPaidWaiting(req,res,order){
  if(acceptanceMissing(req.body.acceptance))return err(res,'Confirm court acceptance before purchase');
  const declared=parseCourtOrder(req.body?.courtOrder);
  if(!declared.ok)return err(res,'court_order_state_required');
  Object.assign(order,{courtOrderState:declared.state,courtOrderCounty:declared.county||null,acceptance:acceptanceRecord(req,declared)});
  await rememberCourtOrder(req,declared);
  // One rule check decides: open the course, or keep the payment and flag the refund.
  if(!await holdBlockedPayment(order,order.heldPayment)){
    await mailer.enqueue('payment',req.user.email,undefined,order.locale);
    order.paid=true;order.paidAt=order.heldPayment.receivedAt;flagWaitingDuplicates(db.orders,order);
  }
  delete order.heldPayment;save();
  return res.json({id:order.id});
}
app.post('/api/buy',oneBuyAtATime(async(req,res)=>{try{let courtOrder=null;
const mine=Object.values(db.orders).filter(o=>o.user===req.user.id&&o.course.id===req.body.id);let paidWaiting=mine.find(o=>o.heldPayment);
const named=parseCourtOrder(req.body.courtOrder);
// The copy the buyer already has for the state named in this request. Without a state, any copy counts.
const owned=paidSibling(db.orders,{user:req.user.id,course:{id:req.body.id},courtOrderState:named.ok?named.state:null});
// Already has the course: the waiting payment is a second one. This works even if the course has left the catalog.
// A waiting payment that names a different state belongs to another court order, so it is finished below instead.
let flagged=false;if(paidWaiting){for(const copy of mine.filter(o=>o.paid))if(flagWaitingDuplicates(db.orders,copy))flagged=true;if(flagged)save();paidWaiting=mine.find(o=>o.heldPayment)}
// A request that just flagged a payment never goes on to ask for another one.
if(flagged&&!paidWaiting)return res.json({id:(owned||mine.find(o=>o.paid)).id});
if(!paidWaiting&&owned&&mine.some(customerDuplicatePayment))return res.json({id:owned.id});
if(paidWaiting)return await finishPaidWaiting(req,res,paidWaiting);
const c=(await storage.coursesExternal()?await storage.readLiveCourse(req.body.id):db.courses[req.body.id]),method=req.body.method;if(!c||!sellable(c))return err(res,'Course not available for purchase');const existing=c.demo?mine.find(o=>o.paid):owned;if(existing)return res.json({id:existing.id});if(!c.demo&&!['stripe','zelle','paypal'].includes(method))return err(res,'Choose a payment method');if(!c.demo&&method==='zelle'&&!zelleEnabled)return err(res,'Zelle not configured');if(!c.demo&&acceptanceMissing(req.body.acceptance))return err(res,'Confirm court acceptance before purchase');if(!c.demo&&method==='paypal'&&!paypal)return err(res,'PayPal not configured');if(!c.demo&&method==='stripe'&&!cardEnabled)return err(res,'Stripe not configured');let paymentEmail;
const queueZelleReceipt=async order=>{
  if(order.zelleRequestSentAt||order.zelleReceiptEmail===order.paymentEmail) return;
  order.paymentLocale=req.body.locale==='es'?'es':'en';
  if(await mailer.enqueue('zelleOrder',order.paymentEmail,order)){
    order.zelleReceiptEmail=order.paymentEmail;
    save();
  }
};
// Checked before any payment page, PayPal order or Zelle request, and across all three methods.
const payable=mine.filter(stillPayable);
const reuse=reusableOrders(method==='zelle'?payable.filter(o=>o.method==='zelle'):method==='stripe'?payable.filter(unpaidCardOrder):[],named.state,payable);
if(!c.demo&&named.ok&&reuse.ambiguous)return err(res,UNCLEAR_UNPAID_ORDERS,409);
if(!c.demo&&method==='zelle'){
  paymentEmail=String(req.body.acceptance?.paymentEmail??'').trim();
  if(paymentEmail.length>254||!/^\S+@\S+\.\S+$/.test(paymentEmail))return err(res,'Enter a valid email for the Zelle payment request');
  const [pending]=reuse.orders;
  if(pending){
    courtOrder=await enforceCourtOrder(req,res,c.id);if(!courtOrder)return;
    pending.courtOrderState=courtOrder.state;pending.courtOrderCounty=courtOrder.county||null;
    if(pending.acceptance&&!String(pending.acceptance.state||'').trim())pending.acceptance.state=courtOrder.state;
    if(!pending.zelleRequestSentAt&&pending.paymentEmail!==paymentEmail)pending.paymentEmail=paymentEmail;
    pending.locale=req.body.locale==='es'?'es':'en';
    save();
    await queueZelleReceipt(pending);
    return res.json({id:pending.id});
  }
}if(!c.demo&&method==='stripe'){
  const open=reuse.orders.at(-1);
  if(open){
    courtOrder=await enforceCourtOrder(req,res,c.id);if(!courtOrder)return;
    return res.json(await openCardCheckout(open,c,req.body.locale,{
      amount:coursePriceCents(c,method),acceptance:acceptanceRecord(req,courtOrder),
      courtOrderState:courtOrder.state,courtOrderCounty:courtOrder.county||null,
    }));
  }
}if(!c.demo&&method==='zelle'&&!zelleCheckoutEnabled)return err(res,'Zelle not configured');if(!c.demo){courtOrder=await enforceCourtOrder(req,res,c.id);if(!courtOrder)return}const orderId=uid();const placed=await storage.placeOrderCourse(orderId,c);const o={id:orderId,user:req.user.id,course:placed.course,courseVersion:placed.version,amount:coursePriceCents(c,c.demo?'demo':method),method:c.demo?'demo':method,paid:c.demo,index:0,elapsed:0,last:0,acceptance:c.demo?null:acceptanceRecord(req,courtOrder),courtOrderState:courtOrder?.state||null,courtOrderCounty:courtOrder?.county||null,created:new Date().toISOString()};o.locale=req.body.locale==='es'?'es':'en';if(o.method==='zelle'){o.paymentCode=newOrderReference(db.orders);o.paymentEmail=paymentEmail;}db.orders[o.id]=o;save();if(o.method==='zelle')await queueZelleReceipt(o);if(o.method==='paypal'){
  const session=await beforeDeadline(limit=>paypal.create(o,base,req.body.locale,limit),cardCheckoutMs);
  o.checkout=session.id;
  o.approvalUrl=session.url;
  save();
  return res.json({url:session.url});
}if(o.method==='stripe')return res.json(await openCardCheckout(o,c,req.body.locale));res.json({id:o.id,zelle:o.method==='zelle'?process.env.ZELLE_RECIPIENT:null})}catch{err(res,'Payment setup failed',503)}}));
const canIssue=o=>orderCanIssue(o,certificateOptions());
function state(o, viewer) {
  const course = o.paid ? publicCourse(o.course) : { title: o.course.title, titleEs: o.course.titleEs, hours: o.course.hours, lessons: [] };
  const block = customerCourseStateBlock(o);
  if (block) {
    return {
      id: o.id, paid: false, method: o.method, courseStateBlocked: true, courtOrderState: block.courtOrderState,
      index: o.index, elapsed: o.elapsed, required: required(o), cert: publicCertificate(o.cert),
      caseNumber: storedCaseNumber(o.caseNumber), completed: completed(o), course,
    };
  }
  if (customerDuplicatePayment(o)) {
    return {
      id: o.id, reference: o.paymentCode ?? o.reference ?? o.id, paid: false, method: o.method, amount: o.amount, duplicatePayment: true,
      index: o.index, elapsed: o.elapsed, required: required(o), completed: completed(o), course,
    };
  }
  if (customerComingSoon(o)) {
    return {
      id: o.id, paid: false, method: o.method, comingSoon: true, paymentReceived: o.refundNeeded === true || undefined,
      index: o.index, elapsed: o.elapsed, required: required(o), cert: publicCertificate(o.cert),
      caseNumber: storedCaseNumber(o.caseNumber), completed: completed(o), course,
    };
  }
  return {
    id: o.id, reference: o.paymentCode ?? (!o.paid ? o.reference : undefined) ?? o.id, zelleRequestSentAt: o.zelleRequestSentAt,
    paid: o.paid, courtStateNeeded: Boolean(o.heldPayment) || undefined, method: o.method, amount: o.amount, approvalUrl: o.method === 'paypal' && !o.paid ? o.approvalUrl : undefined,
    refund: publicRefund(o.refund), index: o.index, elapsed: o.elapsed, required: required(o), cert: publicCertificate(o.cert),
    caseNumber: storedCaseNumber(o.caseNumber), completed: completed(o), course,
    paymentEmail: o.method === 'zelle' && !o.paid ? o.paymentEmail ?? (viewer ? viewer.email : db.users[o.user]?.email) : undefined,
    zelle: o.method === 'zelle' && !o.paid && zelleEnabled ? process.env.ZELLE_RECIPIENT : null,
  };
}app.use('/api/order/:id',async(req,res,next)=>{try{const o=db.orders[req.params.id];if(!o||o.user!==req.user.id)return err(res,'Order not found',404);req.order=await storage.bindOrderView(o);next()}catch(error){next(error)}});app.get('/api/order/:id/chirp/:voice/:segment',(req,res)=>{
  const order=req.order;
  if(!order.paid)return err(res,'Narration unavailable',404);
  return serveChirp(req,res,order.course.lessons[order.index]);
});
app.get('/api/order/:id/audio/:voice',(req,res,next)=>respondOrderAudio(req,res,next,{order:req.order,store:audioStore,sendFile(name){const root=req.order.course.demo?path.resolve('demo-audio'):path.resolve(path.dirname(file),'audio');if(!fs.existsSync(path.join(root,name)))return err(res,'Audio file missing',404);res.sendFile(name,{root});}}));app.post('/api/order/:id/answer',(req,res)=>{const o=req.order;if(!o.paid||o.cert||completed(o)||o.elapsed<required(o))return err(res,'Complete minimum lesson time first');const lesson=o.course.lessons[o.index];
const answers=req.body?.choices;
const correct=lesson.quiz
  ? Array.isArray(answers)&&answers.length===lesson.quiz.length&&lesson.quiz.every((item,i)=>answers[i]===item.correct)
  : req.body?.choice===lesson.correct;
if(!correct)return err(res,'Review the lesson and try again');o.index++;o.elapsed=0;o.lastActivity=Date.now();o.last=0;delete o.recordedTiming;if(completed(o)&&canIssue(o))o.cert=buildCertificate(o,{id:uid(),date:certificateDate(o.courtOrderState,new Date(),req.body?.timeZone),holderName:req.user.name});save();res.json(state(o))});app.post('/api/order/:id/case-number',caseThrottle,(req,res)=>{const parsed=normalizeCaseNumber(req.body?.caseNumber);if(!parsed.ok)return err(res,parsed.error);const o=req.order;if(!o.cert?.id)return err(res,'No certificate was issued for this enrollment.',404);if(parsed.value==null)delete o.caseNumber;else o.caseNumber=parsed.value;save();res.json({caseNumber:storedCaseNumber(o.caseNumber)})});
app.get('/api/order/:id/feedback', (req, res) => {
  if (!req.order.paid || req.order.course.demo) return err(res, 'Course feedback is unavailable', 403);
  return res.json(req.order.feedback ?? {});
});
app.post('/api/order/:id/feedback', (req, res) => {
  const order = req.order;
  if (!order.paid || order.course.demo) return err(res, 'Course feedback is unavailable', 403);
  const { lessonIndex, reflection, rating, comment } = req.body ?? {};
  if (lessonIndex !== undefined) {
    if (!Number.isInteger(lessonIndex) || lessonIndex < 0 || !order.course.lessons[lessonIndex] ||
        !(lessonIndex < order.index || (lessonIndex === order.index && order.elapsed >= required(order)))) {
      return err(res, 'Reflection opens after the minimum lesson time', 409);
    }
    if (typeof reflection !== 'string' || !reflection.trim() || reflection.length > 1000) {
      return err(res, 'Enter an optional reflection of 1–1,000 characters');
    }
    (order.feedback ??= {}).reflections ??= {};
    order.feedback.reflections[lessonIndex] = reflection.trim();
  } else {
    if (!completed(order)) return err(res, 'Course feedback opens after completion', 409);
    if (rating !== undefined && (!Number.isInteger(rating) || rating < 1 || rating > 5)) return err(res, 'Choose a rating from 1 to 5');
    if (typeof comment !== 'string' || comment.length > 1500 || (rating === undefined && !comment.trim())) {
      return err(res, 'Enter a rating or a comment of up to 1,500 characters');
    }
    (order.feedback ??= {}).survey = { rating, comment: comment.trim() };
  }
  save();
  return res.json(order.feedback);
});
app.post('/api/order/:id/card-checkout',async(req,res)=>{try{
  const o=req.order;
  const paid=o.paid?o:paidSibling(db.orders,o);
  if(paid){if(flagWaitingDuplicates(db.orders,paid))save();if(!o.heldPayment)return res.json({id:paid.id})}
  if(o.heldPayment)return res.status(403).json({error:'court_order_state_required',courseId:o.course.id});
  if(!cardEnabled||!unpaidCardOrder(o))return err(res,'Payment unavailable for this order',409);
  const c=await storage.coursesExternal()?await storage.readLiveCourse(o.course.id):db.courses[o.course.id];
  if(!c||!sellable(c)||coursePriceCents(c,'stripe')!==o.amount)return err(res,'Course not available for purchase');
  // Older orders can lack the court order state. Never reopen payment until the buyer declares it on the court form.
  if(!normalizeStateCode(o.courtOrderState))return res.status(403).json({error:'court_order_state_required',courseId:c.id});
  if(courseStateDecision(await storage.listCourseStateRules(),c.id,o.courtOrderState).blocked)return err(res,blockedCourseLine(o.courtOrderState,req.body?.locale==='es'?'es':'en'),403);
  res.json(await openCardCheckout(o,c,req.body?.locale));
}catch{err(res,'Payment setup failed',503)}});
// Record a payment PayPal has completed: open the course, wait for the state, or flag the refund.
async function settlePayPal(o,capture,email){
  const payment={method:'paypal',reference:String(capture),amount:o.amount};
  delete o.paypalUnconfirmedAt;
  if(await holdBlockedPayment(o,payment)){save();return}
  o.paypalCapture=capture;
  if(holdStatelessPayment(o,payment)){save();return}
  o.paid=true;
  o.paidAt=new Date().toISOString();
  flagWaitingDuplicates(db.orders,o);
  save();
  await mailer.enqueue('payment',email,undefined,o.locale);
}
// PayPal may have taken the money without telling us, and the buyer may never come back. Leave a note for staff.
// This is saved on its own, after the request has let go of the store, so it never keeps other buyers waiting.
function notePayPalUnconfirmed(id,checkout){
  Promise.resolve(storage.change(state=>{
    const o=state.orders?.[id];
    if(!o||o.checkout!==checkout||o.paid||o.heldPayment||o.refundNeeded||o.paypalUnconfirmedAt)return false;
    o.paypalUnconfirmedAt=new Date().toISOString();
  })).catch(error=>console.error('PayPal note was not saved',{orderId:id,...apiErrorLogFields(error)}));
}
app.post('/api/order/:id/paypal-confirm',async(req,res)=>{
  const o=req.order;
  if(o.method!=='paypal'||!o.checkout||!paypal)return err(res,'PayPal checkout unavailable');
  if(o.paid||o.heldPayment)return res.json(state(o));
  // Runs when the answer is sent, and also when the buyer closes the page while PayPal is still working.
  const {id,checkout}=o;
  res.once('close',()=>{if(!res.writableFinished||res.statusCode!==200)notePayPalUnconfirmed(id,checkout)});
  try {
    // Money that would have to be sent straight back is never taken: the buyer already has this course for the
    // same court order, or it can no longer be sold. A payment PayPal has already completed is still recorded.
    const owned=paidSibling(db.orders,o);
    const charge=!owned&&o.refundNeeded!==true&&!unpaidSaleWithdrawn(o)&&!paymentAccessDenied(o,await storage.listCourseStateRules());
    const capture=await beforeDeadline(limit=>paypal.capture(o,{...limit,charge}),cardCheckoutMs);
    // The buyer left and Postgres has already closed this request. Nothing can be saved here; staff have the note.
    if(res.destroyed&&storage.middleware)return;
    if(capture)await settlePayPal(o,capture,req.user.email);
    res.json(state(!capture&&owned?owned:o));
  }catch{err(res,'PayPal confirmation unavailable. Check payment status again.',503)}
});
app.post('/api/order/:id/refund', (req, res) => {
  const prepared = req.refundPrepared;
  const o = req.order;
  if (!prepared || prepared.orderId !== o.id || prepared.userId !== req.user.id) return err(res, 'Refund request unavailable');
  if (!o.paid || o.course.demo || !completed(o) || o.refund) {
    void storage.deleteEvidence(prepared.evidenceId);
    return err(res, 'Refund request unavailable');
  }
  o.refund = {
    status: 'requested',
    reason: prepared.reason,
    rejectionDate: prepared.rejectionDate,
    requestedAt: new Date().toISOString(),
    evidenceId: prepared.evidenceId,
    evidenceName: prepared.evidenceName,
    evidenceMime: prepared.evidenceMime,
    evidenceBytes: prepared.evidenceBytes,
  };
  save();
  res.json(state(o));
});
app.use('/api/admin',(req,res,next)=>req.user.admin?next():err(res,'Administrator only',403));
app.get('/api/admin/course-state-rules', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ rules: await storage.listCourseStateRules() });
  } catch (error) {
    next(error);
  }
});
app.post('/api/admin/course-state-rules', async (req, res, next) => {
  try {
    const applied = await applyCourseStateBlock({
      writeRule: () => writeCourseStateRule(req.body, {
        courses: db.courses,
        readCourse: courseId => storage.readAdminCourse(courseId),
        saveRule: rule => storage.saveCourseStateRule({
          ...rule,
          updatedBy: typeof req.user?.id === 'string' ? req.user.id.slice(0, 80) : null,
        }),
      }),
      orders: db.orders,
      save,
      expireSession: stripe ? sessionId => stripe.checkout.sessions.expire(sessionId) : null,
      respondAfterCommit: storage.respondAfterCommit,
    });
    if (applied.body?.error) return err(res, applied.body.error);
    if (applied.deferred) {
      res.end();
      return;
    }
    res.json(applied.body);
  } catch (error) {
    if (error?.message === 'Invalid course state rule' || error?.message === 'Internal note must be 500 characters or fewer' || error?.message === 'Unknown course') return err(res, error.message);
    next(error);
  }
});
app.post('/api/admin/course-state-rules/delete', async (req, res, next) => {
  try {
    const courseId = typeof req.body?.courseId === 'string' ? req.body.courseId.trim() : '';
    const state = normalizeStateCode(req.body?.state);
    if (!/^[a-z0-9-]{1,80}$/.test(courseId) || !state) return err(res, 'Invalid course state rule');
    await storage.deleteCourseStateRule(courseId, state);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});
function sendEvidence(res, file) {
  const mime = file.mime === 'image/png' || file.mime === 'application/pdf' ? file.mime : 'image/jpeg';
  const ext = file.ext === 'png' || file.ext === 'pdf' ? file.ext : 'jpg';
  res.set({
    'Content-Type': mime,
    'Content-Disposition': `attachment; filename="rejection-letter.${ext}"`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.send(file.bytes);
}
app.get('/api/admin/refund/:id/evidence', async (req, res, next) => {
  try {
    const source = refundEvidenceSource(await storage.readAdminRefund(req.params.id));
    if (!source) return err(res, 'Rejection letter not found', 404);
    if (source.evidenceId) {
      const file = await storage.getEvidence(source.evidenceId);
      if (!file) return err(res, 'Rejection letter not found', 404);
      return sendEvidence(res, file);
    }
    return sendEvidence(res, { mime: source.legacy.mime, ext: source.legacy.ext, bytes: Buffer.from(source.legacy.data, 'base64') });
  } catch (error) {
    next(error);
  }
});
app.get('/api/admin/refund-evidence/:id', async (req, res, next) => {
  try {
    const owned = await storage.readAdminEvidenceOwned(req.params.id);
    if (!owned) return err(res, 'Rejection letter not found', 404);
    const file = await storage.getEvidence(req.params.id);
    if (!file) return err(res, 'Rejection letter not found', 404);
    return sendEvidence(res, file);
  } catch (error) {
    next(error);
  }
});
mountSupport(app, db, save, mailer.enqueue, { readAdminSupport: () => storage.readAdminSupport() });
app.get('/api/admin/course-feedback', async (req, res, next) => {
  try {
    const body = await storage.readAdminFeedback(req.query.courseId);
    if (!body) return err(res, 'Choose an existing course');
    return res.json(body);
  } catch (error) {
    next(error);
  }
});
app.get('/api/admin/report', async (req, res, next) => {
  try {
    res.json(await storage.readAdminReport(req.query.range));
  } catch (error) {
    next(error);
  }
});
app.get('/api/admin', async (req, res, next) => {
  try {
    res.json(await storage.readAdminHome());
  } catch (error) {
    next(error);
  }
});
app.post('/api/admin/course', async (req, res, next) => {
  try {
    const c = storedCourse(req.body || {});
    if (c.id === seed.id) return err(res, 'Demo course is immutable; choose a new ID');
    if (!/^[a-z0-9-]{1,80}$/.test(c.id) || typeof c.title !== 'string' || !c.title.trim() || !Number.isInteger(c.hours) || c.hours < 1 || c.hours > 100 || !Array.isArray(c.lessons) || !c.lessons.every(l => typeof l.title === 'string' && typeof l.text === 'string' && typeof l.question === 'string' && Array.isArray(l.options) && l.options.length >= 2 && l.options.every(x => typeof x === 'string') && Number.isInteger(l.correct) && l.correct >= 0 && l.correct < l.options.length && Number.isInteger(l.minutes) && l.minutes > 0) || (c.published === true && (!c.lessons.length || c.lessons.reduce((n, l) => n + l.minutes, 0) !== c.hours * 60 || c.lessons.some(l => !l.title.trim() || !l.text.trim() || !l.question.trim() || l.options.some(option => !option.trim()))))) return err(res, 'Invalid course: lesson minutes must total course hours × 60');
    if (c.priceCents !== undefined && (!Number.isInteger(c.priceCents) || c.priceCents < 100 || c.priceCents > 1000000)) return err(res, 'Invalid price in cents');
    const saved = courseForSave({ ...c, demo: false, published: c.published === true }, db.courses?.[c.id]);
    if (!saved || dropsLiveLessons(saved, db.courses?.[c.id])) return err(res, 'Refusing to drop live course lessons', 409);
    if (await storage.coursesExternal()) {
      await storage.saveCourseRecord(saved);
      refreshCatalogCache();
      return res.json({ ok: true });
    }
    db.courses[c.id] = saved;
    save();
    refreshCatalogCache();
    res.json({ ok: true });
  } catch (error) {
    if (error?.status === 409) return err(res, error.message, 409);
    next(error);
  }
});
app.post('/api/admin/course/import', async (req, res) => {
  const sources = req.body?.courses;
  if (!Array.isArray(sources) || sources.length < 1 || sources.length > 30) {
    return err(res, 'Upload between 1 and 30 course drafts');
  }
  try {
    const drafts = sources.map((source, index) => validateDraft(source, planned, 'Course ' + (index + 1)));
    if (await storage.coursesExternal()) {
      const result = await storage.importCourseDrafts(drafts);
      if (result.added.length) refreshCatalogCache();
      return res.json(result);
    }
    const result = insertDrafts(db.courses, drafts);
    if (result.added.length) { save(); refreshCatalogCache(); }
    return res.json(result);
  } catch (error) {
    return err(res, error.message, 400);
  }
});

const parseRevisions = express.json({ limit: '32mb' });
app.post('/api' + revisionPath, (req, res, next) => {
  parseRevisions(req, res, error => {
    if (error) return err(res, error.status === 413 ? 'Revision files exceed the size limit' : 'Choose valid JSON revision files', error.status || 400);
    return next();
  });
}, async (req, res, next) => {
  try {
  const { revisions, token } = req.body ?? {};
  const ids = Array.isArray(revisions) ? revisions.map(item => item?.originalCourseId).filter(id => typeof id === 'string') : [];
  const external = storage.pool ? await storage.coursesExternal() : false;
  let courses = db.courses;
  if (external) {
    courses = {};
    for (const id of ids) {
      const course = await storage.readLiveCourse(id);
      if (course) courses[id] = course;
    }
  }
  let plan;
  try {
    plan = prepareCourseRevision(courses, revisions, planned);
  } catch (error) {
    return err(res, error.message);
  }
  const immediate = courseReviseImmediate();
  const summary = plan.summary.map(course => ({ ...course, status: immediate ? 'live' : 'pending' }));
  if (token === undefined) return res.json({ token: plan.token, courses: summary });
  if (token !== plan.token) return err(res, 'The catalog or revision files changed. Preview the revisions again.', 409);
  if (storage.pool) {
    await storage.commitCourseRevisions(plan, { immediate });
    if (immediate && !external) {
      applyRevisionToMap(db.courses, plan, { immediate: true });
      save();
    }
  } else {
    applyRevisionToMap(db.courses, plan, { immediate });
    save();
  }
  refreshCatalogCache();
  return res.json({ courses: summary });
  } catch (error) {
    next(error);
  }
});

function completeDraftLanguage(lesson) {
  return lesson && [lesson.title, lesson.text, lesson.narrationScript, lesson.question]
    .every(value => typeof value === 'string' && value.trim()) &&
    Array.isArray(lesson.options) && lesson.options.length >= 2 &&
    lesson.options.every(option => typeof option === 'string' && option.trim());
}

app.get('/api/admin/course/:id', async (req, res, next) => {
  try {
    const course = await storage.readAdminCourse(req.params.id);
    if (!course || course.demo) return err(res, 'Course not found', 404);
    res.json(course);
  } catch (error) {
    next(error);
  }
});
app.post('/api/admin/course/revision/approve', async (req, res, next) => {
  try {
  const id = req.body?.id;
  if (typeof id !== 'string' || !id) return err(res, 'No pending revision for that course', 409);
  if (!storage.pool) {
    const course = db.courses[id];
    const pending = course?.pendingRevision;
    if (!pending?.lessons) return err(res, 'No pending revision for that course', 409);
    course.lessons = pending.lessons;
    if (pending.titleEs) course.titleEs = pending.titleEs;
    if (pending.language) course.language = pending.language;
    delete course.pendingRevision;
    save();
    refreshCatalogCache();
    return res.json({ ok: true });
  }
  const approved = await storage.approveCourseRevision(id);
  if (!approved) return err(res, 'No pending revision for that course', 409);
  if (!(await storage.coursesExternal())) {
    const course = Object.hasOwn(db.courses, id) ? db.courses[id] : null;
    if (course) {
      course.lessons = approved.course.lessons;
      if (approved.course.titleEs) course.titleEs = approved.course.titleEs;
      if (approved.course.language) course.language = approved.course.language;
      delete course.pendingRevision;
      delete course.pendingVersion;
      save();
    }
  }
  refreshCatalogCache();
  return res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});
app.post('/api/admin/course/approve', async (req, res, next) => {
  try {
  const id = req.body?.id;
  const external = storage.pool ? await storage.coursesExternal() : false;
  const course = external ? await storage.readLiveCourse(id) : (typeof id === 'string' && Object.hasOwn(db.courses, id) ? db.courses[id] : null);
  if (!course || course.demo || regulated.has(course.category) ||
      !planned.some(item => !item.regulated && item.category === course.category && item.hours === course.hours)) {
    return err(res, 'Educational course not eligible for approval', 409);
  }
  if (course.published) return err(res, 'Only unpublished drafts can be approved here', 409);
  if (typeof course.title !== 'string' || !course.title.trim() || typeof course.titleEs !== 'string' || !course.titleEs.trim() ||
      !Number.isInteger(course.priceCents) || course.priceCents < 100 || course.priceCents > 1000000 ||
      !Array.isArray(course.lessons) || !course.lessons.length ||
      !course.lessons.every(lesson => completeDraftLanguage(lesson) && completeDraftLanguage(lesson.es) &&
        lesson.options.length === lesson.es.options.length && Number.isInteger(lesson.correct) &&
        lesson.correct >= 0 && lesson.correct < lesson.options.length &&
        Number.isInteger(lesson.minutes) && lesson.minutes > 0) ||
      course.lessons.reduce((minutes, lesson) => minutes + lesson.minutes, 0) !== course.hours * 60) {
    return err(res, 'Review draft needs complete bilingual lessons, valid checkpoints, and matching course time', 409);
  }

  try {
    course.lessons.forEach((lesson, index) => validateHourlyQuiz(lesson, 'Lesson ' + (index + 1)));
  } catch (error) {
    return err(res, error.message, 409);
  }

  const reviewedAt = new Date().toISOString();
  if (external) {
    await storage.saveCourseRecord({
      ...course,
      reviewed: true,
      reviewedAt,
      reviewedBy: req.user.id,
      published: true,
      salesPaused: false,
    });
    refreshCatalogCache();
    return res.json({ ok: true });
  }
  course.reviewed = true;
  course.reviewedAt = reviewedAt;
  course.reviewedBy = req.user.id;
  course.published = true;
  course.salesPaused = false;
  save();
  refreshCatalogCache();
  return res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.post('/api/admin/zelle-request-sent',async(req,res,next)=>{
  try {
    const order=db.orders[req.body.id];
    if(!zelleEnabled||!order||order.method!=='zelle'||order.paid||order.cancelReason==='course_state_blocked'||order.cancelReason===WITHDRAWN_SALE_REASON||isWithdrawnCourse(order.course?.id)) return err(res,'Pending Zelle order required');
    order.paymentEmail??=db.users[order.user]?.email;
    if(!order.paymentEmail) return err(res,'Customer email unavailable');
    if(!order.zelleRequestSentAt){
      order.zelleRequestSentAt=new Date().toISOString();
      await mailer.enqueue('zelleRequestSent',order.paymentEmail,order);
    }
    save();
    res.json({ok:true});
  } catch (error) {
    if (!res.headersSent) next(error);
  }
});
app.post('/api/admin/confirm',async(req,res,next)=>{try{const o=db.orders[req.body.id];if(!zelleEnabled||!o||o.method!=='zelle'||o.paid||o.heldPayment||!String(req.body.reference||'').trim())return err(res,'Valid pending Zelle order and bank reference required');const ref=String(req.body.reference).trim().slice(0,200);if(zelleReferenceTaken(db.orders,o.id,ref))return err(res,'Bank reference already used',409);const held=await holdBlockedPayment(o,{method:'zelle',reference:ref,amount:o.amount});if(held)return res.json({ok:true,refundNeeded:true});o.paymentCode??=o.reference;o.reference=ref;o.confirmedBy=req.user.id;if(holdStatelessPayment(o,{method:'zelle',reference:ref,amount:o.amount})){save();return res.json({ok:true,courtStateNeeded:true})}o.paid=true;o.paidAt??=new Date().toISOString();flagWaitingDuplicates(db.orders,o);await mailer.enqueue('payment',db.users[o.user]?.email,undefined,o.locale);save();res.json({ok:true})}catch(error){if(!res.headersSent)next(error)}});
// Staff ask PayPal about a pending order. This never takes money: it only records a payment PayPal already completed.
app.post('/api/admin/paypal-check',async(req,res)=>{
  const o=Object.hasOwn(db.orders,String(req.body.id))?db.orders[req.body.id]:null;
  if(!paypal||!o||o.method!=='paypal'||!o.checkout||o.paid||o.heldPayment||o.refundNeeded)return err(res,'Pending PayPal order required');
  try{
    const {capture,result}=await beforeDeadline(limit=>paypal.find(o,limit),cardCheckoutMs);
    if(capture){
      await settlePayPal(o,capture,db.users[o.user]?.email);
      o.paypalCheckedBy=req.user.id;save();
    }
    // Ten minutes on, no charge can still be on its way, so the order goes back to an ordinary unpaid one.
    else if(result==='not_paid'&&Date.now()-Date.parse(o.paypalUnconfirmedAt)>600000){delete o.paypalUnconfirmedAt;save()}
    res.json({result:o.refundNeeded?'refund_needed':o.heldPayment?'court_state_needed':result});
  }catch{err(res,'PayPal did not answer. Try again.',503)}
});
app.post('/api/admin/refund',(req,res)=>{const o=db.orders[req.body.id],reference=String(req.body.reference||'').trim();if(o?.refundNeeded===true&&o.paid!==true){if(!recordRefundSent(o,{payment:req.body.payment,reference,by:req.user.id}))return err(res,'Payment waiting for a refund and actual refund transaction reference required');save();return res.json({ok:true})}if(!o||o.refund?.status!=='requested'||!reference)return err(res,'Pending request and actual refund transaction reference required');o.refund={...o.refund,status:'refunded',reference:reference.slice(0,200),amount:o.amount,refundedAt:new Date().toISOString(),by:req.user.id};save();res.json({ok:true})});
app.use('/api',(req,res)=>err(res,'API endpoint not found',404));
app.use('/api', handleApiError);
let indexShell;
async function readIndexShell() {
  if (indexShell) return indexShell;
  try {
    indexShell = await fs.promises.readFile(path.resolve('dist/index.html'), 'utf8');
    return indexShell;
  } catch {
    return '<!doctype html><html lang="en"><head><meta charset="UTF-8"><title>CourtOrdered.me</title></head><body><div id="root"></div></body></html>';
  }
}
function wantsDocument(pathname) {
  return !pathname.startsWith('/assets/') && !path.extname(pathname);
}
function sendCatalogOutage(res, type = 'html', locale = 'en', route = '/catalog') {
  res.status(503).set('Retry-After', '60').set('Cache-Control', 'no-store');
  if (type === 'xml') {
    res.set('Content-Type', 'text/plain; charset=utf-8').send('Catalog temporarily unavailable\n');
    return;
  }
  const refId = crypto.randomUUID();
  console.error(JSON.stringify({
    refId,
    status: 503,
    code: 'CATALOG_OUTAGE',
    route,
    method: 'GET',
    timestamp: new Date().toISOString(),
    name: 'Error',
  }));
  res.type('html').send(withAlertFlag(renderStatusPage({ kind: 'oops', locale, refId, path: route, alerts: alertsConfigured() }), alertsConfigured()));
}
async function sendDocument(req, res, status, route, catalog) {
  const shell = await readIndexShell();
  const alerts = alertsConfigured();
  let signedIn = false;
  try {
    signedIn = Boolean(await storage.readIdentity(sessionToken(req)));
  } catch {
    signedIn = false;
  }
  const allowClarity = clarityEnabled() && clarityAllowedDocument(route, {
    search: requestSearch(req),
    signedIn,
  });
  if (allowClarity) res.set('Content-Security-Policy', contentSecurityPolicy({ allowClarity: true }));
  const clarityTags = allowClarity ? clarityDocumentTags(clarityProjectId()) : '';
  res.status(status).set('Cache-Control', 'no-store').set('Content-Type', 'text/html; charset=utf-8');
  res.send(withAlertFlag(withTestHooks(injectDocument(shell, route, catalog, { alerts, clarityTags })), alerts));
}
slashRedirect = async req => {
  const raw = String(req.originalUrl || '/');
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  const queryAt = raw.indexOf('?');
  const search = queryAt === -1 ? '' : raw.slice(queryAt);
  const pathOnly = req.path || '/';
  if (pathOnly.startsWith('//')) return null;
  const topic = /^\/courses\/[^/]+$/.test(pathOnly) || /^\/es\/cursos\/[^/]+$/.test(pathOnly);
  let catalog = [];
  let catalogReady = !topic;
  if (topic) {
    try {
      catalog = await loadPublicCatalog();
      catalogReady = Array.isArray(catalog);
    } catch {
      catalogReady = false;
    }
  }
  return trailingSlashLocation(pathOnly, search, catalog, { catalogReady });
};
app.get('/robots.txt', (_req, res) => {
  res.status(200).set('Content-Type', 'text/plain; charset=utf-8').send(renderRobots());
});
async function sendLlms(res, render) {
  let catalog = [];
  try {
    catalog = await loadPublicCatalog();
  } catch (error) {
    console.error('Public catalog unavailable', apiErrorLogFields(error));
  }
  res.status(200).set('Content-Type', 'text/plain; charset=utf-8').set('Cache-Control', 'no-store').send(render(Array.isArray(catalog) ? catalog : []));
}
app.get('/llms.txt', async (_req, res) => {
  await sendLlms(res, renderLlmsTxt);
});
app.get('/llms-full.txt', async (_req, res) => {
  await sendLlms(res, renderLlmsFullTxt);
});
app.get('/sitemap.xml', async (_req, res) => {
  try {
    res.status(200).set('Content-Type', 'application/xml; charset=utf-8').set('Cache-Control', 'no-store').send(renderSitemap(await loadPublicCatalog()));
  } catch (error) {
    console.error('Public catalog unavailable', apiErrorLogFields(error));
    sendCatalogOutage(res, 'xml');
  }
});
if (testHooksEnabled()) {
  app.get(['/__test/error', '/es/__test/error'], (req, res, next) => {
    const error = testServerError();
    error.code = 'TEST_FAILURE';
    next(error);
  });
}
app.get('*', async (req, res, next) => {
  if (!wantsDocument(req.path)) return next();
  const preview = classifyDocument(req.path, [], { catalogReady: false });
  if (preview.id === 'forgot-password' || preview.id === 'reset-password') {
    try { await sendDocument(req, res, 200, preview, []); }
    catch (error) { next(error); }
    return;
  }
  try {
    const catalog = await loadPublicCatalog();
    const route = classifyDocument(req.path, catalog);
    await sendDocument(req, res, route.status, route, catalog);
  } catch (error) {
    if (preview.id === 'not-found') {
      try { await sendDocument(req, res, 404, preview, []); }
      catch (sendError) { next(sendError); }
      return;
    }
    console.error('Public catalog unavailable', apiErrorLogFields(error));
    sendCatalogOutage(res, 'html', localeFromPath(req.path), requestLogPath(req));
  }
});
mountHashedAssets(app);
app.get('/index.html', (req, res) => {
  const raw = String(req.originalUrl || '/index.html');
  const queryAt = raw.indexOf('?');
  const search = queryAt === -1 ? '' : raw.slice(queryAt);
  res.redirect(301, '/' + search);
});
app.use(express.static('dist', { index: false }));
app.get('*', (_req, res) => {
  res.status(404).set('Content-Type', 'text/plain; charset=utf-8').send('Not found');
});
app.use(handleServerError);
await loadPublicCatalog().catch(()=>console.warn('Catalog warmup unavailable'));
try {
  await withdrawUnsellableOpenOrders(fn => storage.change(fn), {
    expireSession: stripe ? sessionId => stripe.checkout.sessions.expire(sessionId) : undefined,
  });
} catch (error) {
  console.error('Unsellable order cancellation failed', apiErrorLogFields(error));
}
app.listen(process.env.PORT||3001,()=>{
  mailer.start();
  void storage.purgeFailedEmails?.().catch(error => {
    console.error('Failed email cleanup failed', apiErrorLogFields(error));
  });
  console.log('CourtOrdered.me running');
  setImmediate(() => {
    void storage.logEffectiveTimeouts?.();
    void storage.logIdentityReadCounts?.();
  });
});
