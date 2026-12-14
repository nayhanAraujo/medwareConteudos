import test from 'node:test';
import assert from 'node:assert/strict';
import { cursorUsage, withUsage } from './usage.mjs';
test('only actual SDK final counters and safe metadata leave bridge', () => {
 const u = cursorUsage({status:'finished',model:{id:'composer-actual'},requestId:'req-1',usage:{inputTokens:12,outputTokens:3,totalTokens:15,cacheReadTokens:0,reasoningTokens:2},result:'PRIVATE',error:{message:'SECRET'},cost:123});
 assert.equal(u.inputTokens,12); assert.equal(u.cachedInputTokens,0); assert.equal(u.model,'composer-actual');
 assert.equal(u.actualCost,null); assert.equal(u.currency,null); assert.ok(!JSON.stringify(u).includes('PRIVATE'));
 const missing=cursorUsage({status:'cancelled',model:{id:'contains private spaces'},usage:{totalTokens:-1,inputTokens:1.5}});
 assert.equal(missing.totalTokens,null); assert.equal(missing.inputTokens,null); assert.equal(missing.model,null); assert.equal(missing.outcome,'Cancelled');
});
test('one terminal event despite duplicate report and failure after final result', async () => {
 const lines=[];
 await assert.rejects(withUsage(async report=>{await report({status:'finished',id:'run-1'});await report({status:'finished'});throw Error('PRIVATE')},l=>lines.push(l)));
 assert.equal(lines.length,2); assert.equal(lines[0],'AI_USAGE_STARTED'); assert.equal(JSON.parse(lines[1].slice(9)).outcome,'Succeeded');
 assert.ok(!lines.join('').includes('PRIVATE'));
});
test('rejected attempt emits failed with null counts', async () => {
 const lines=[]; await assert.rejects(withUsage(async()=>{throw Error('SECRET')},l=>lines.push(l)));
 assert.equal(lines.length,2);const u=JSON.parse(lines[1].slice(9));assert.equal(u.outcome,'Failed');assert.equal(u.inputTokens,null);
});

test('fresh dedicated agent supplies actual charged cents including zero and billing failure remains unknown', async () => {
 const lines=[];
 await withUsage(async report=>{await report({status:'error',usage:{inputTokens:3}}, {getUsage:async()=>({cost:{chargedCents:0,rawCostCents:999},usage:{inputTokens:7}})})},l=>lines.push(l));
 let u=JSON.parse(lines.at(-1).slice(9));assert.equal(u.chargedCents,0);assert.equal(u.currency,'USD');assert.equal(u.inputTokens,3);assert.equal(u.outcome,'Failed');
 lines.length=0;
 await withUsage(async report=>{await report({status:'finished'}, {getUsage:async()=>{throw Error('PRIVATE')}})},l=>lines.push(l));
 u=JSON.parse(lines.at(-1).slice(9));assert.equal(u.chargedCents,null);assert.equal(u.currency,null);assert.ok(!lines.join('').includes('PRIVATE'));
});

test('CLI exits after pending billing even when SDK holds timers and disposal never finishes', async () => {
 const {spawn} = await import('node:child_process');
 const path = new URL('./usage.mjs', import.meta.url).href;
 const script = `import {withUsage,disposeUsageAgent,finishBridge} from ${JSON.stringify(path)};
 const agent={getUsage:()=>{setInterval(()=>{},1000);return new Promise(()=>{})},[Symbol.asyncDispose]:()=>new Promise(()=>{})};
 await withUsage(async report=>{await report({status:'finished',usage:{inputTokens:2}},agent);process.stdout.write('complete');await disposeUsageAgent(agent)});finishBridge();`;
 const started=Date.now();
 const child=spawn(process.execPath,['--input-type=module','-e',script],{stdio:['ignore','pipe','pipe']});
 let output='';let error='';child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>error+=v);
 const guard=setTimeout(()=>child.kill(),6000);
 try {
  const code=await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve)});
  assert.equal(code,0);assert.equal(output,'complete');assert.ok(Date.now()-started<5500);
  assert.equal(error.split('\n').filter(l=>l.startsWith('AI_USAGE:')).length,1);
 } finally {clearTimeout(guard);}
});
