'use strict';
// Brevo SMS transport. No message is sent unless explicitly invoked by the server.
// The caller must enforce one notification per trip using a durable database record.
function normalizeUsPhone(value) {
  const digits=String(value||'').replace(/\D/g,'');
  if(digits.length===10)return '+1'+digits;
  if(digits.length===11&&digits[0]==='1')return '+'+digits;
  return null;
}
const WEB_CONSENT_VERSION='arrival-sms-en-v1';
const webArrivalConsent=(version,phone)=>version===WEB_CONSENT_VERSION?normalizeUsPhone(phone):null;
const ARRIVAL_MESSAGE='Pimentel Transportation LLC: Your driver has arrived at your pickup location. Reply STOP to opt out or HELP for help. Msg & data rates may apply.';
function createArrivalSmsSender({apiKey, sender, fetchImpl=globalThis.fetch}={}) {
  return async function sendArrivalSms({phone, consentPhone}={}) {
    if(!apiKey)throw new Error('Brevo SMS API key not configured');
    const recipient=normalizeUsPhone(phone);
    if(!recipient)throw new Error('Invalid passenger phone');
    if(normalizeUsPhone(consentPhone)!==recipient)throw new Error('No SMS consent for this recipient');
    const smsSender=normalizeUsPhone(sender);
    if(!smsSender)throw new Error('Registered SMS sender is not configured');
    if(typeof fetchImpl!=='function')throw new Error('SMS transport unavailable');
    const response=await fetchImpl('https://api.brevo.com/v3/transactionalSMS/send',{
      method:'POST',
      signal:AbortSignal.timeout(8000),
      headers:{'api-key':apiKey,'Content-Type':'application/json','Accept':'application/json'},
      body:JSON.stringify({type:'transactional',unicodeEnabled:false,sender:smsSender.slice(1),recipient:recipient.slice(1),content:ARRIVAL_MESSAGE})
    });
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error('Brevo SMS request failed: HTTP '+response.status);
    return {messageId:result.messageId||null,recipient,status:'accepted'};
  };
}
module.exports={normalizeUsPhone,createArrivalSmsSender,ARRIVAL_MESSAGE,webArrivalConsent};
