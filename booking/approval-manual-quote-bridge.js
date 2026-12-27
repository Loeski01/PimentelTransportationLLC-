'use strict';
const {timingSafeEqual}=require('node:crypto');
const HOSTS={true:'pimentel-dispatch-production.onrender.com',false:'pimentel-dispatch-qa-isolated.onrender.com'};
const fields={register:['canonical'],issue:['baseFareCents','adminId','grantHash'],preview:['hash'],accept:['hash','amountCents','paymentReference'],
 claim:['notice','recipient'],complete:['notice','recipient','outcome']};
const refOK=r=>typeof r==='string'&&/^PT-Q-[A-F0-9]{24}$/.test(r);
function match(a,b){if(typeof a!=='string'||Buffer.byteLength(a)<32||typeof b!=='string')return false;const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y)}
function valid(op,ref,d){return refOK(ref)&&Object.hasOwn(fields,op)&&d&&Object.getPrototypeOf(d)===Object.prototype&&Object.keys(d).length===fields[op].length&&fields[op].every(k=>Object.hasOwn(d,k))}
function createRemoteManualQuote({expectedLivemode,base,secret,fetchImpl=fetch}){
 const u=new URL(base);
 if(typeof expectedLivemode!=='boolean'||!match(secret,secret)||u.origin!=='https://'+HOSTS[String(expectedLivemode)]||u.pathname!=='/'||u.username||u.password||u.search||u.hash)throw Error('Wrong quote server');
 async function call(op,reference,data){
  if(!valid(op,reference,data))throw Error('Invalid quote operation');
  const r=await fetchImpl(new URL('/approval-manual-internal/'+op,u),{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json','X-Booking-Service-Key':secret},body:JSON.stringify({reference,expectedLivemode,data})});
  if(!r.ok)throw Error('Quote operation unverified');
  const result=await r.json();if(result.reference!==reference||result.expectedLivemode!==expectedLivemode)throw Error('Quote result mismatch');return result.result;
 }
 async function listPending(){
  const r=await fetchImpl(new URL('/approval-manual-internal/pending',u),{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json','X-Booking-Service-Key':secret},body:JSON.stringify({expectedLivemode})});
  if(!r.ok)throw Error('Pending quote notices unavailable');const body=await r.json();
  if(body.expectedLivemode!==expectedLivemode||!Array.isArray(body.notices)||body.notices.length>12||body.notices.some(n=>!refOK(n.reference)||!['request','quote'].includes(n.notice)||!['admin','customer'].includes(n.recipient)))throw Error('Invalid pending notices');
  return body.notices;
 }
 return {listPending,register:(ref,canonical)=>call('register',ref,{canonical}),issue:(ref,baseFareCents,adminId,grantHash)=>call('issue',ref,{baseFareCents,adminId,grantHash}),
 preview:(ref,hash)=>call('preview',ref,{hash}),accept:(ref,hash,amountCents,paymentReference)=>call('accept',ref,{hash,amountCents,paymentReference}),
 claim:(ref,notice,recipient)=>call('claim',ref,{notice,recipient}),complete:(ref,notice,recipient,outcome)=>call('complete',ref,{notice,recipient,outcome})};
}
function registerManualQuoteBridge({app,store,secret,expectedLivemode}){
 app.post('/approval-manual-internal/pending',async(req,res)=>{
  res.setHeader('Cache-Control','no-store');if(!match(secret,req.get('X-Booking-Service-Key'))||req.body?.expectedLivemode!==expectedLivemode)return res.sendStatus(403);
  try{return res.json({expectedLivemode,notices:await store.listPending()});}catch{return res.sendStatus(503);}
 });
 app.post('/approval-manual-internal/:operation',async(req,res)=>{
  res.setHeader('Cache-Control','no-store');const {operation}=req.params,{reference,expectedLivemode:mode,data}=req.body||{};
  if(!match(secret,req.get('X-Booking-Service-Key'))||mode!==expectedLivemode)return res.sendStatus(403);
  if(!valid(operation,reference,data))return res.sendStatus(400);
  try{
   let result;
   if(operation==='register')result=await store.register(reference,data.canonical);
   if(operation==='issue')result=await store.issue(reference,data.baseFareCents,data.adminId,data.grantHash);
   if(operation==='preview')result=await store.preview(reference,data.hash);
   if(operation==='accept')result=await store.accept(reference,data.hash,data.amountCents,data.paymentReference);
   if(operation==='claim')result=await store.claim(reference,data.notice,data.recipient);
   if(operation==='complete')result=await store.complete(reference,data.notice,data.recipient,data.outcome);
   return res.json({reference,expectedLivemode,result:result??null});
  }catch{return res.sendStatus(503);}
 });
}
module.exports={createRemoteManualQuote,registerManualQuoteBridge};
