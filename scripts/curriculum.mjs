import fs from 'node:fs';
// Select explicit module IDs; never truncate a course automatically.
export function assemble(master, variant){
 if(!Array.isArray(master.modules)||!Array.isArray(variant.moduleIds)||!variant.moduleIds.length)throw Error('Modules required');
 const ids=new Set(variant.moduleIds);if(ids.size!==variant.moduleIds.length)throw Error('Duplicate module');
 const lessons=variant.moduleIds.map(id=>{const m=master.modules.find(m=>m.id===id);if(!m)throw Error('Unknown module '+id);return structuredClone(m)});
 if(!lessons.every(l=>Number.isInteger(l.minutes)&&l.minutes>0))throw Error('Invalid minutes');
 const minutes=lessons.reduce((n,l)=>n+l.minutes,0);if(minutes!==variant.hours*60)throw Error('Duration mismatch');
 if(master.regulated)throw Error('Regulated variants require separately approved curriculum and delivery');
 return {id:variant.id,title:variant.title,category:master.category,hours:variant.hours,priceCents:variant.hours*100,masterVersion:master.version,lessons,published:false,reviewed:false};
}
if(process.argv[2]){const [m,v,out]=process.argv.slice(2);fs.writeFileSync(out,JSON.stringify(assemble(JSON.parse(fs.readFileSync(m)),JSON.parse(fs.readFileSync(v))),null,2));}
