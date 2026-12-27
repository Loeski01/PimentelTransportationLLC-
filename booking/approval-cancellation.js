'use strict';
const {randomBytes,createHash,createHmac,timingSafeEqual}=require('node:crypto');
const POLICY_VERSION='2026-12-05-v1';
const validRef=s=>typeof s==='string'&&/^PT-[A-Z0-9-]{8,64}$/.test(s);
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const tokenHash=(reference,token)=>createHash('sha256').update('pt-cancel-v1\0'+reference+'\0'+token).digest('hex');
// Only the random capability is emailed; store its binding hash and expiry.
// A GET must only show the preview. Consume the token atomically with POST
// confirmation, with no external scripts, Referrer-Policy: no-referrer.
function createCancellationGrant(reference){
 if(!validRef(reference))throw Error('Invalid booking reference');
 const token=randomBytes(32).toString('base64url');
 return {token,hash:tokenHash(reference,token)};
}
// Durable email retries need the same capability without persisting it in plaintext.
// Dedicated secret must be configured only on the booking server.
function deriveCancellationGrant(reference,secret){
 if(!validRef(reference)||typeof secret!=='string'||Buffer.byteLength(secret)<32)throw Error('Dedicated cancellation link secret required');
 const token=createHmac('sha256',secret).update('pt-cancel-capability-v1\0'+reference).digest('base64url');
 return {token,hash:tokenHash(reference,token)};
}
function verifyCancellationGrant({reference,token,hash}){
 if(!validRef(reference)||!tokenPattern.test(token||'')||!/^[a-f0-9]{64}$/.test(hash||''))return false;
 return timingSafeEqual(Buffer.from(hash,'hex'),Buffer.from(tokenHash(reference,token),'hex'));
}
// A reservation may contain two legs. After any leg begins, a self-service
// refund cannot safely assume the unperformed portion's price; require review.
// All times come from stored, validated UTC instants, not the device clock.
function cancellationDecision(record,{now=new Date(),actor='customer'}={}){
 if(!record||record.policyVersion!==POLICY_VERSION||!['customer','company'].includes(actor))throw Error('Unverified policy');
 const requestedAt=now instanceof Date?now.getTime():Date.parse(now);
 const pickup=Date.parse(record.firstPickupAt);
 if(!Number.isFinite(requestedAt)||!Number.isFinite(pickup))throw Error('Invalid cancellation time');
 if(['cancelled','cancellation_pending','refund_pending','refunded','partially_refunded'].includes(record.state))
  return {action:'existing_cancellation',refundCents:0};
 if(record.anyLegStarted||record.anyLegCompleted||['started','completed','no_show','arrived','waiting'].includes(record.tripState)||requestedAt>=pickup)
  return {action:'manual_review',reason:'service_may_have_started'};
 if(record.paymentState==='approved_pending_payment'||record.paymentState==='pending_verification'||record.paymentState==='processing')
  return {action:'cancel_and_reconcile',reason:'payment_outcome_uncertain'};
 if(!['unpaid','card_registered','customer_action_required','paid'].includes(record.paymentState))throw Error('Unknown payment state');
 const received=record.amountReceivedCents;
 if(!Number.isSafeInteger(received)||received<0)throw Error('Invalid received amount');
 if(record.paymentState!=='paid'&&received!==0)throw Error('Payment state mismatch');
 if(record.paymentState==='paid'&&received<=0)throw Error('Missing paid amount');
 const approvedConfirmed=record.confirmed===true;
 const fullRefund=actor==='company'||!approvedConfirmed||pickup-requestedAt>=24*60*60*1000;
 return {action:received?'cancel_and_refund':'cancel_without_payment',refundCents:fullRefund?received:Math.round(received/2),refundPercent:fullRefund?100:50};
}
module.exports={createCancellationGrant,deriveCancellationGrant,verifyCancellationGrant,cancellationDecision,POLICY_VERSION};
