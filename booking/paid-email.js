'use strict';

const {createHash} = require('node:crypto');
const recipients = Object.freeze(['customer', 'admin']);

function paidEmailIdempotencyKey(reference, recipient) {
 const bytes = createHash('sha256').update('pimentel-paid-email-v1\0'+reference+'\0'+recipient).digest().subarray(0,16);
 // RFC 9562 UUID version 8 (application-defined hash), RFC variant.
 bytes[6]=(bytes[6]&15)|128;
 bytes[8]=(bytes[8]&63)|128;
 const hex=bytes.toString('hex');
 return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

function isBrevoIdempotencyReplay(error) {
 return error?.code==='duplicate_parameter'&&/idempotency[ _-]*key/i.test(error.message||'');
}

async function sendPaidEmailRecipients({reference, checkpoints, send}) {
 const results=await Promise.allSettled(recipients.map(async recipient=>{
  if(checkpoints.isRecorded(recipient))return;
  await send(recipient,paidEmailIdempotencyKey(reference,recipient));
  await checkpoints.markRecorded(recipient);
 }));
 if(results.some(result=>result.status==='rejected'))throw Error('Paid booking email delivery failed');
}

module.exports={paidEmailIdempotencyKey,isBrevoIdempotencyReplay,sendPaidEmailRecipients};
