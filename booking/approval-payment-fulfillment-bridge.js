'use strict';
const {timingSafeEqual}=require('node:crypto');
const HOSTS={true:'pimentel-dispatch-production.onrender.com',false:'pimentel-dispatch-qa-isolated.onrender.com'};
const refOK=v=>typeof v==='string'&&/^PT-A-[A-F0-9]{24}$/.test(v);
const fields={
 registerCardNotice:['hash'],fulfillPaid:[],previewCancellation:[],requestCancellation:['token'],requestCompanyCancellation:['adminId'],
 claimNotice:['notice','recipient'],completeNotice:['notice','recipient','outcome']
};
function matched(expected,supplied){
 if(typeof expected!=='string'||Buffer.byteLength(expected)<32||typeof supplied!=='string')return false;
 const a=Buffer.from(expected),b=Buffer.from(supplied);
 return a.length===b.length&&timingSafeEqual(a,b);
}
function valid(operation,reference,data){
 return Object.hasOwn(fields,operation)&&refOK(reference)&&data&&Object.getPrototypeOf(data)===Object.prototype&&Object.keys(data).length===fields[operation].length&&fields[operation].every(k=>Object.hasOwn(data,k));
}
function createRemoteApprovalFulfillment({expectedLivemode,base,secret,fetchImpl=fetch}){
 if(typeof expectedLivemode!=='boolean'||!matched(secret,secret))throw Error('Dedicated server authorization required');
 const u=new URL(base);
 if(u.protocol!=='https:'||u.hostname!==HOSTS[String(expectedLivemode)]||u.port||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Wrong dispatch mode');
 async function call(operation,reference,data={}){
  if(!valid(operation,reference,data))throw Error('Invalid fulfillment operation');
  const resp=await fetchImpl(new URL('/approval-fulfillment-internal/'+operation,u),{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json','X-Booking-Service-Key':secret},
   body:JSON.stringify({reference,expectedLivemode,data})
  });
  if(!resp.ok)throw Error('Dispatch fulfillment result not verified');
  const result=await resp.json();
  if(result.reference!==reference||result.expectedLivemode!==expectedLivemode||
   result.result?.reference!==undefined&&result.result.reference!==reference)throw Error('Fulfillment acknowledgement mismatch');
  return result.result;
 }
 async function claimReconcileBatch(){
  const resp=await fetchImpl(new URL('/approval-fulfillment-internal/reconcile-batch',u),{method:'POST',redirect:'error',
   signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json','X-Booking-Service-Key':secret},body:JSON.stringify({expectedLivemode})});
  if(!resp.ok)throw Error('Reconciliation batch unverified');
  const result=await resp.json();
  if(result.expectedLivemode!==expectedLivemode||!Array.isArray(result.references)||result.references.length>12||result.references.some(r=>!refOK(r))||new Set(result.references).size!==result.references.length)throw Error('Invalid reconciliation batch');
  return result.references;
 }
 return {claimReconcileBatch,registerCardNotice:(ref,hash)=>call('registerCardNotice',ref,{hash}),fulfillPaid:ref=>call('fulfillPaid',ref),
  previewCancellation:ref=>call('previewCancellation',ref),requestCancellation:(ref,token)=>call('requestCancellation',ref,{token}),
  requestCompanyCancellation:(ref,adminId)=>call('requestCompanyCancellation',ref,{adminId}),
  claimNotice:(ref,notice,recipient)=>call('claimNotice',ref,{notice,recipient}),
  completeNotice:(ref,notice,recipient,outcome)=>call('completeNotice',ref,{notice,recipient,outcome})};
}
function registerApprovalFulfillmentService({app,expectedLivemode,secret,fulfillment,outbox,enabled=false}){
 if(!enabled)return;
 if(typeof expectedLivemode!=='boolean'||!matched(secret,secret)||!fulfillment||!outbox)throw Error('Fulfillment service missing dependencies');
 app.post('/approval-fulfillment-internal/reconcile-batch',async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(!matched(secret,req.get('X-Booking-Service-Key'))||req.body?.expectedLivemode!==expectedLivemode)return res.sendStatus(403);
  try{return res.json({expectedLivemode,references:await outbox.claimReconcileBatch()});}catch{return res.sendStatus(503);}
 });
 app.post('/approval-fulfillment-internal/:operation',async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(!matched(secret,req.get('X-Booking-Service-Key')))return res.sendStatus(403);
  const {operation}=req.params,{reference,expectedLivemode:mode,data}=req.body||{};
  if(mode!==expectedLivemode)return res.sendStatus(403);
  if(!valid(operation,reference,data))return res.sendStatus(400);
  try{
   let result;
   if(operation==='claimNotice')result=await outbox.claim(reference,data.notice,data.recipient);
   else if(operation==='completeNotice')result=await outbox.complete(reference,data.notice,data.recipient,data.outcome);
   else if(operation==='registerCardNotice')result=await fulfillment.registerCardNotice(reference,data.hash);
   else if(operation==='requestCancellation')result=await fulfillment.requestCancellation(reference,data.token);
   else if(operation==='requestCompanyCancellation')result=await fulfillment.requestCompanyCancellation(reference,data.adminId);
   else if(operation==='fulfillPaid')result=await fulfillment.fulfillPaid(reference);
   else if(operation==='previewCancellation')result=await fulfillment.previewCancellation(reference);
   return res.json({reference,expectedLivemode,result:result??null});
  }catch{return res.sendStatus(503);}
 });
}
module.exports={createRemoteApprovalFulfillment,registerApprovalFulfillmentService};
