const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../app.js'),'utf8');
const start=source.indexOf('const transientDatabaseError=');
const end=source.indexOf('if(require.main===module)startWithRetry()',start);
assert.ok(start>=0 && end>start,'startup retry implementation exists');
function harness(errors){
 const delays=[];let attempts=0;
 const context=vm.createContext({startDispatch:async()=>{const error=errors[attempts++];if(error)throw error;},console:{warn(){}},setTimeout:(fn,ms)=>{delays.push(ms);fn();}});
 vm.runInContext(source.slice(start,end)+'\nthis.run=startWithRetry;',context);
 return {run:context.run,delays,attempts:()=>attempts};
}
const error=code=>Object.assign(new Error(code),{code});
test('startup recovers after transient PostgreSQL failures',async()=>{
 const h=harness([error('57P03'),error('ECONNRESET')]);
 await h.run();assert.equal(h.attempts(),3);assert.deepEqual(h.delays,[1000,2000]);
});
test('retry delay is capped at thirty seconds',async()=>{
 const h=harness(Array.from({length:8},()=>error('ECONNREFUSED')));
 await h.run();assert.equal(h.attempts(),9);assert.deepEqual(h.delays,[1000,2000,4000,8000,16000,30000,30000,30000]);
});
test('fatal authentication error is not retried',async()=>{
 const h=harness([error('28P01')]);await assert.rejects(h.run(),{code:'28P01'});assert.equal(h.attempts(),1);assert.deepEqual(h.delays,[]);
});
test('connection timeout without code is retried',async()=>{
 const h=harness([new Error('timeout exceeded when trying to connect')]);await h.run();assert.equal(h.attempts(),2);assert.deepEqual(h.delays,[1000]);
});
