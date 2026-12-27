'use strict';
const {createHash}=require('node:crypto');
const {rowRecord}=require('./approval-payment-store');
const {CONSENT_VERSION}=require('./approval-payment-gateway');
const {POLICY_VERSION}=require('./approval-cancellation');
function bostonPickupTime(date,time){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw Error('Invalid local pickup');
 const [y,m,d]=date.split('-').map(Number),[hh,mm]=time.split(':').map(Number);
 const wall=Date.UTC(y,m-1,d,hh,mm);
 const fmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
 const matches=[4,5].map(h=>new Date(wall+h*3600000)).filter(candidate=>{
  const p=Object.fromEntries(fmt.formatToParts(candidate).filter(x=>x.type!=='literal').map(x=>[x.type,Number(x.value)]));
  return p.year===y&&p.month===m&&p.day===d&&p.hour===hh&&p.minute===mm;
 });
 if(matches.length!==1)throw Error('Nonexistent or ambiguous Boston pickup time');
 return matches[0];
}
function stable(value){
 if(value===null||typeof value==='string'||typeof value==='boolean')return JSON.stringify(value);
 if(typeof value==='number'&&Number.isFinite(value))return JSON.stringify(value);
 if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
 if(value&&Object.getPrototypeOf(value)===Object.prototype)return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stable(value[k])).join(',')+'}';
 throw Error('Invalid canonical values');
}
function canonicalTerms({reference,canonical,amountCents,currency,consentVersion,policyVersion}){
 if(!/^PT-A-[A-F0-9]{24}$/.test(reference)||!canonical||!['transfer','hourly','round_trip'].includes(canonical.service)||
   currency!=='usd'||consentVersion!==CONSENT_VERSION||policyVersion!==POLICY_VERSION)throw Error('Invalid canonical terms');
 const b=canonical.booking;
 if(!b||['name','email','phone','from','to','date','time','passengers','tier'].some(k=>typeof b[k]!=='string'||!b[k].trim())||
  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)||!Number.isSafeInteger(b.fareCents)||b.fareCents<1||
  !Number.isSafeInteger(b.tipCents)||b.tipCents<0||b.fareCents+b.tipCents!==amountCents||amountCents>10000000)throw Error('Invalid canonical booking');
 if(canonical.service==='hourly'&&(!Number.isInteger(b.durationMinutes)||b.durationMinutes<(b.tier==='comfort'?120:180)||b.durationMinutes>1440||b.durationMinutes%15))throw Error('Invalid hourly duration');
 const pickup=bostonPickupTime(b.date,b.time);
 if(canonical.service==='round_trip'){
  if(bostonPickupTime(b.returnDate,b.returnTime)<=pickup)throw Error('Invalid return pickup');
 }else if(b.returnDate!==undefined||b.returnTime!==undefined)throw Error('Unexpected return pickup');
 const payload=stable(canonical);
 if(Buffer.byteLength(payload)>32768)throw Error('Canonical booking too large');
 return {payload,digest:createHash('sha256').update(payload).digest('hex'),pickup};
}
function createApprovalHoldingStore({db,expectedLivemode}){
 if(!db||typeof db.connect!=='function'||typeof expectedLivemode!=='boolean')throw Error('Explicit mode and database required');
 async function registerInTransaction(client,input){
  const {reference,canonical,amountCents,consentVersion,policyVersion}=input;
  const {payload,digest,pickup}=canonicalTerms(input);
  const inserted=await client.query(`INSERT INTO pt_booking_payment_authorizations(
     reference,stripe_livemode,booking_kind,amount_cents,currency,consent_version,
     consent_accepted_at,cancellation_policy_version,first_pickup_at)
     VALUES($1,$2,$3,$4,'usd',$5,NOW(),$6,$7) ON CONFLICT(reference) DO NOTHING RETURNING reference`,
    [reference,expectedLivemode,canonical.service,amountCents,consentVersion,policyVersion,pickup]);
   if(inserted.rows.length){
    await client.query('INSERT INTO pt_booking_payment_requests(reference,canonical_digest,booking_payload) VALUES($1,$2,$3::jsonb)',[reference,digest,payload]);
   }
   const existing=await client.query(`SELECT a.*,r.canonical_digest,r.booking_payload=$3::jsonb AS same_payload
    FROM pt_booking_payment_authorizations a JOIN pt_booking_payment_requests r USING(reference)
    WHERE a.reference=$1 AND a.stripe_livemode=$2 FOR UPDATE OF a,r`,[reference,expectedLivemode,payload]);
   const row=existing.rows[0];
   if(!row||row.canonical_digest!==digest||!row.same_payload||row.amount_cents!==amountCents||
      row.consent_version!==consentVersion||row.cancellation_policy_version!==policyVersion||row.booking_kind!==canonical.service||
      new Date(row.first_pickup_at).getTime()!==pickup.getTime())throw Object.assign(Error('Booking details differ; create a new request'),{status:409});
   return rowRecord(row); // No booking PII or digest returned to the payment client.
 }
 async function registerRequest(input){
  const client=await db.connect();
  try{await client.query('BEGIN');const row=await registerInTransaction(client,input);await client.query('COMMIT');return row;}
  catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
 }
 return {registerRequest,registerInTransaction};
}
module.exports={createApprovalHoldingStore,canonicalTerms,bostonPickupTime,stable};
