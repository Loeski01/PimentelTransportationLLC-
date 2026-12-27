'use strict';
const {timingSafeEqual}=require('node:crypto');
// Only the company's known dedicated dispatch services are allowed, keyed to
// test/live mode. No caller-provided URL, SQL or operation name is executed.
const HOSTS={true:'pimentel-dispatch-production.onrender.com',false:'pimentel-dispatch-qa-isolated.onrender.com'};
const OP_FIELDS={
 load:[],registerRequest:['canonical','amountCents','currency','consentVersion','policyVersion'],
 bindSetup:['customerId','sessionId'],expireSetup:['sessionId'],registerCard:['customerId','sessionId','setupIntentId','paymentMethodId'],
 approve:['adminId'],claimIntentCreation:[],storeIntent:['paymentIntentId'],claimConfirmation:['paymentIntentId'],claimRecovery:['paymentIntentId'],
 recordVerifiedPayment:['paymentIntentId','amountReceivedCents'],recordNonPaid:['paymentIntentId','state'],
 storeCancellationGrant:['hash','expiresAt'],recordVerifiedCancellation:['paymentIntentId'],claimRefund:[],recordVerifiedRefund:['refundId','amountRefundedCents','status']
};
const refValid=v=>typeof v==='string'&&/^PT-[A-Z0-9-]{8,64}$/.test(v);
function secretMatches(a,b){
 if(typeof a!=='string'||typeof b!=='string'||Buffer.byteLength(a)<32)return false;
 const aa=Buffer.from(a),bb=Buffer.from(b);
 return aa.length===bb.length&&timingSafeEqual(aa,bb);
}
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
function validateInput(reference,operation,data){
 if(!Object.hasOwn(OP_FIELDS,operation)||!refValid(reference)||!object(data)||Object.keys(data).some(k=>!OP_FIELDS[operation].includes(k)))throw Error('Invalid payment-state operation');
}
function createRemoteApprovalStore({expectedLivemode,base,secret,fetchImpl=fetch}){
 if(typeof expectedLivemode!=='boolean'||!secretMatches(secret,secret))throw Error('Dedicated approval bridge configuration required');
 const url=new URL(base);
 if(url.protocol!=='https:'||url.hostname!==HOSTS[String(expectedLivemode)]||url.username||url.password||url.port||url.pathname!=='/'||url.search||url.hash)throw Error('Wrong dispatch host for Stripe mode');
 async function call(operation,reference,data={}){
  validateInput(reference,operation,data);
  const r=await fetchImpl(new URL('/approval-payment-internal/'+operation,url).href,{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(12000),
   headers:{'Content-Type':'application/json','X-Booking-Service-Key':secret},
   body:JSON.stringify({reference,expectedLivemode,data})
  });
  if(!r.ok)throw Object.assign(Error('Dispatch payment-state request failed; reconcile uncertain state'),{status:r.status===409?409:503});
  const result=await r.json();
  if(result.reference!==reference||result.expectedLivemode!==expectedLivemode)throw Error('Dispatch payment-state acknowledgement mismatch');
  if(result.record&&(result.record.reference!==reference||result.record.expectedLivemode!==expectedLivemode))throw Error('Dispatch payment-state record mismatch');
  return result.record??undefined;
 }
 return {
  load:reference=>call('load',reference),
  registerRequest:({reference,...data})=>call('registerRequest',reference,data),
  bindSetup:(reference,data)=>call('bindSetup',reference,data),
  expireSetup:(reference,sessionId)=>call('expireSetup',reference,{sessionId}),
  registerCard:(reference,data)=>call('registerCard',reference,data),
  approve:(reference,adminId)=>call('approve',reference,{adminId}),
  claimIntentCreation:reference=>call('claimIntentCreation',reference),
  storeIntent:(reference,paymentIntentId)=>call('storeIntent',reference,{paymentIntentId}),
  claimConfirmation:(reference,paymentIntentId)=>call('claimConfirmation',reference,{paymentIntentId}),
  claimRecovery:(reference,paymentIntentId)=>call('claimRecovery',reference,{paymentIntentId}),
  recordVerifiedPayment:(reference,data)=>call('recordVerifiedPayment',reference,data),
  recordNonPaid:(reference,data)=>call('recordNonPaid',reference,data),
  storeCancellationGrant:(reference,data)=>call('storeCancellationGrant',reference,data),
  recordVerifiedCancellation:(reference,paymentIntentId)=>call('recordVerifiedCancellation',reference,{paymentIntentId}),
  claimRefund:reference=>call('claimRefund',reference),
  recordVerifiedRefund:(reference,data)=>call('recordVerifiedRefund',reference,data)
 };
}
// Must be mounted with a dedicated credential on the verified dispatch host.
// Register is supplied by a trusted handler that also checks the durable
// canonical booking (not simply a caller-specified fare).
function registerApprovalStoreService({app,expectedLivemode,secret,store,registerCanonicalRequest,enabled=false}){
 if(!enabled)return;
 if(typeof expectedLivemode!=='boolean'||!secretMatches(secret,secret)||typeof registerCanonicalRequest!=='function')throw Error('Approval store service configuration missing');
 app.post('/approval-payment-internal/:operation',async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(!secretMatches(secret,req.get('X-Booking-Service-Key')))return res.sendStatus(403);
  const {operation}=req.params,{reference,expectedLivemode:mode,data}=req.body||{};
  if(mode!==expectedLivemode)return res.sendStatus(403);
  try{validateInput(reference,operation,data);}catch{return res.sendStatus(400);}
  try{
   let out;
   if(operation==='load')out=await store.load(reference);
   else if(operation==='registerRequest')out=await registerCanonicalRequest({reference,...data});
   else if(operation==='approve')out=await store.approve(reference,data.adminId);
   else if(operation==='expireSetup')out=await store.expireSetup(reference,data.sessionId);
   else if(operation==='storeIntent'||operation==='claimConfirmation'||operation==='claimRecovery'||operation==='recordVerifiedCancellation')out=await store[operation](reference,data.paymentIntentId);
   else out=await store[operation](reference,data);
   if(out&&(out.reference!==reference||out.expectedLivemode!==expectedLivemode))throw Error('Payment record mismatch');
   return res.json({reference,expectedLivemode,record:out??null});
  }catch(e){return res.sendStatus(e.status===409?409:503);}
 });
}
module.exports={createRemoteApprovalStore,registerApprovalStoreService};
