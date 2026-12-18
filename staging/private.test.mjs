import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import express from 'express';
import {PGlite} from '@electric-sql/pglite';
import {checkSettings,gate,candidate,stageHost,inspectDatabase,fixtures,sample} from './private.mjs';

const pass=randomBytes(32).toString('hex');
const logins={tester:createHash('sha256').update(pass).digest('hex')};
const settings={
  APP_ENV:'staging',BASE_URL:'https://'+stageHost,DEMO:'true',REQUIRE_POSTGRES:'true',
  DATABASE_URL:'postgresql://co_stage_app:fixture@co-stage-pg-example.db.ondigitalocean.com:25060/co_stage?sslmode=require',
  DATABASE_CA_CERT:'-----BEGIN CERTIFICATE-----',
  STAGE_LOGINS_SHA256:JSON.stringify(logins)
};
test('only the isolated service configuration can start',()=>{
  assert.deepEqual(checkSettings(settings).users,logins);
  for (const change of [{APP_ENV:'production'},{BASE_URL:'https://courtordered.me'},{STAGE_LOGINS_SHA256:'{}'},
    {ENABLE_SALES:'true'},{ENABLE_EMAIL:'true'},{ENABLE_OFFICIAL_CERTIFICATES:'true'},
    {STRIPE_SECRET_KEY:'test'},{PAYPAL_CLIENT_ID:'test'},{GOOGLE_CLIENT_ID:'test'},
    {DATABASE_CA_CERT:''},{DATABASE_URL:''},{REQUIRE_POSTGRES:'false'},{DEMO:'false'},
    {DATABASE_URL:settings.DATABASE_URL.replace('co-stage-pg','different-cluster')},
    {DATABASE_URL:settings.DATABASE_URL.replace('co_stage_app','doadmin')},
    {DATABASE_URL:settings.DATABASE_URL.replace('/co_stage?', '/defaultdb?')}]) {
    assert.throws(()=>checkSettings({...settings,...change}));
  }
});
test('both hostnames require a known user and HTTPS for all routes, including assets',async t=>{
  const app=express();
  app.set('trust proxy','loopback');
  app.use(gate(logins));
  app.use((req,res)=>res.json({noCredential:!req.headers.authorization}));
  const s=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>s.once('listening',resolve));
  t.after(()=>s.close());
  const origin='http://127.0.0.1:'+s.address().port;
  for (const host of [stageHost,'sample.ondigitalocean.app']) {
    const read=(path,secret,method='GET',protocol='https')=>{
      const headers={'x-forwarded-proto':protocol,host};
      if(secret) headers.Authorization='Basic '+Buffer.from('tester:'+secret).toString('base64');
      return fetch(origin+path,{headers,method});
    };
    for(const path of ['/','/es/','/api/catalog','/assets/app.js','/__stage','/api/health','/terms']) {
      assert.equal((await read(path)).status,401);
      assert.equal((await read(path,'bad')).status,401);
    }
    assert.equal((await read('/',pass,'GET','http')).status,403);
    for(const method of ['POST','PUT','PATCH','DELETE']) assert.equal((await read('/api/buy',pass,method)).status,405);
    const privatePage=await read('/',pass);
    assert.equal(privatePage.headers.get('X-CourtOrdered-Candidate'),candidate);
    assert.match(privatePage.headers.get('X-Robots-Tag'),/noindex/);
    assert.equal((await privatePage.json()).noCredential,true);
    assert.equal((await (await read('/__stage',pass)).json()).candidate,candidate);
  }
});
test('fixture has no users, orders or personal data and never makes a regulated course available',()=>{
  const data=fixtures({id:'demo'});
  assert.equal(Object.values(data.courses).filter(sample).length,2);
  assert.deepEqual(data.users,{});assert.deepEqual(data.orders,{});
  assert.equal(sample({...data.courses['qa-anger-4'],category:'Other'}),false);
});
test('database preflight distinguishes an empty service from unrelated or existing state',async()=>{
  const db=new PGlite('memory://');
  try {
    await db.exec('CREATE ROLE co_stage_app LOGIN; GRANT USAGE, CREATE ON SCHEMA public TO co_stage_app; SET SESSION AUTHORIZATION co_stage_app');
    // PGlite has only its default database. Substitute the expected database
    // name for the fixture, while running all role, catalog and snapshot SQL.
    const client={query:s=>db.query(s.replace('current_database()', "'co_stage'"))};
    await assert.rejects(()=>inspectDatabase({query:s=>db.query(s)}));
    assert.equal(await inspectDatabase(client),'empty');
    await db.exec('RESET SESSION AUTHORIZATION; CREATE TABLE unrelated(id int); SET SESSION AUTHORIZATION co_stage_app');
    await assert.rejects(()=>inspectDatabase(client));
    await db.exec('RESET SESSION AUTHORIZATION; CREATE TABLE courtordered_state(id integer,snapshot jsonb); GRANT SELECT ON courtordered_state TO co_stage_app');
    await db.query('INSERT INTO courtordered_state VALUES (1,$1)',[JSON.stringify(fixtures({id:'demo'}))]);
    await db.exec('SET SESSION AUTHORIZATION co_stage_app');
    assert.equal(await inspectDatabase(client),'ready');
    await db.exec('SET SESSION AUTHORIZATION postgres');
    assert.equal((await db.query('SELECT current_user AS who')).rows[0].who,'postgres');
    await assert.rejects(()=>inspectDatabase(client));
  } finally {await db.close()}
});
