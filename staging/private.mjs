import {createHash, timingSafeEqual} from 'node:crypto';
import pg from 'pg';

export const candidate='5c60bfd0133d7a34916ab4f47d8c0ff48518d8c1';
export const stageHost='staging.courtordered.me';
const digest=value=>createHash('sha256').update(value).digest();
const actor=/^[a-z][a-z0-9_-]{2,31}$/;
function requireTrue(value) {
  if (!value) throw new Error('Missing or unsafe private staging configuration');
}

// This server is only for the staging branch. All checks run before any database writes.
export function checkSettings(env) {
  requireTrue(env.APP_ENV==='staging' && env.BASE_URL==='https://'+stageHost);
  requireTrue(env.REQUIRE_POSTGRES==='true' && env.DEMO==='true');
  requireTrue(!env.ADMIN_EMAIL && !env.ALLOWED_ORIGINS && env.NODE_ENV!=='test');
  for (const [key,value] of Object.entries(env)) {
    if (/^(STRIPE_|PAYPAL_|ZELLE_|GOOGLE_|RESEND_|SMTP_|SPACES_|AWS_|EMAIL_|APPROVED_CERTIFICATE)/.test(key)) requireTrue(!value);
    if (/^ENABLE_/.test(key)) requireTrue(!value || value==='false');
  }
  let db,users;
  try { db=new URL(env.DATABASE_URL); users=JSON.parse(env.STAGE_LOGINS_SHA256); }
  catch { throw new Error('Staging requires a managed connection and login hashes'); }
  requireTrue(['postgres:','postgresql:'].includes(db.protocol));
  requireTrue(/^(private-)?co-stage-pg-[a-z0-9.-]+\.db\.ondigitalocean\.com$/.test(db.hostname));
  requireTrue(db.pathname==='/co_stage' && db.username==='co_stage_app' && db.password.length>0);
  requireTrue([...db.searchParams.keys()].every(k=>k==='sslmode'));
  requireTrue(env.DATABASE_CA_CERT?.includes('BEGIN CERTIFICATE'));
  requireTrue(users && !Array.isArray(users) && typeof users==='object' && Object.keys(users).length>0);
  requireTrue(Object.entries(users).every(([k,v])=>actor.test(k)&&typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)));
  db.search='';
  return {users,db,ca:env.DATABASE_CA_CERT.replaceAll('\\n','\n')};
}

export function gate(users) {
  const missing=Buffer.alloc(32);
  return (req,res,next)=>{
    res.set({'X-Robots-Tag':'noindex, nofollow, noarchive','Cache-Control':'private, no-store','Vary':'Authorization','Referrer-Policy':'no-referrer'});
    if(!req.secure) return res.status(403).end();
    const header=req.headers.authorization||'';
    const value=/^Basic [a-zA-Z0-9+/]+=*$/i.test(header)?Buffer.from(header.slice(6),'base64').toString('utf8'):'';
    const pos=value.indexOf(':'), user=value.slice(0,pos), secret=value.slice(pos+1);
    const known=pos>0 && actor.test(user) && Object.hasOwn(users,user);
    const matches=timingSafeEqual(digest(secret),known?Buffer.from(users[user],'hex'):missing);
    if(!known || !matches || secret.length<32) return res.set('WWW-Authenticate','Basic realm="CourtOrdered staging"').status(401).end();
    delete req.headers.authorization;
    res.set('X-CourtOrdered-Candidate',candidate);
    if(!['GET','HEAD'].includes(req.method)) return res.status(405).set('Allow','GET, HEAD').end();
    if(req.path==='/__stage') return res.json({environment:'staging',candidate,mode:'synthetic read-only'});
    return next();
  };
}

// Only synthetic storefront samples are offered for layout checks. Mutations remain disabled.
export function sample(c) {
  return c.category==='Anger Management' && ['qa-anger-4','qa-anger-8'].includes(c.id);
}
export function fixtures(seed) {
  const courses={[seed.id]:{...seed,demo:true,published:true}};
  for (const hours of [4,8]) {
    const id='qa-anger-'+hours;
    courses[id]={id,title:'Anger Management',titleEs:'Manejo de la ira: reconocer, hacer una pausa y planear',
      category:'Anger Management',description:'Synthetic preview for layout testing.',published:true,
      hours,reviewed:true,demo:false,lessons:Array.from({length:hours},()=>({title:'Pause and plan',
        text:'Staging course sample.',question:'Ready?',options:['No','Yes'],correct:1,minutes:60}))};
  }
  return {users:{},sessions:{},courses,orders:{},supportThreads:{}};
}

export async function inspectDatabase(client) {
  const {rows:[r]}=await client.query(`SELECT current_database() AS db, session_user AS login,
    current_user AS actor, rolsuper OR rolbypassrls AS privileged,
    to_regclass('public.courtordered_state') IS NOT NULL AS initialized,
    EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public') AS occupied
    FROM pg_roles WHERE rolname=current_user`);
  requireTrue(r && r.db==='co_stage' && r.login==='co_stage_app' && r.actor===r.login && !r.privileged);
  if (!r.initialized) {
    requireTrue(!r.occupied);
    return 'empty';
  }
  const {rows:[v]}=await client.query(`SELECT snapshot->'courses' ? 'qa-anger-4' AND
    snapshot->'courses' ? 'qa-anger-8' AND snapshot->'users'='{}'::jsonb AND
    snapshot->'orders'='{}'::jsonb AS synthetic FROM public.courtordered_state WHERE id=1`);
  requireTrue(v?.synthetic===true);
  return 'ready';
}
export async function bootstrap(config,initialize) {
  const client=new pg.Client({connectionString:config.db.href,ssl:{ca:config.ca,rejectUnauthorized:true},
    connectionTimeoutMillis:7500,statement_timeout:30000});
  try {
    await client.connect();
    const status=await inspectDatabase(client);
    if(status==='empty') {
      await initialize();
      requireTrue(await inspectDatabase(client)==='ready');
    }
  } catch {throw new Error('Private staging database verification failed. No local fallback allowed.');}
  finally {await client.end().catch(()=>{});}
}
