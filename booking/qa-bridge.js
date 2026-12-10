'use strict';
const HOST='https://pimentel-dispatch-qa-isolated.onrender.com';
function qaBridge({env=process.env,fetcher=fetch}={}){
 const {STRIPE_QA_TOKEN:token,STRIPE_QA_EMAIL:email,RENDER_SERVICE_NAME:name,STRIPE_BOOKING_SANDBOX:flag}=env;
 if(flag!=='true'||name!=='pimentel-stripe-sandbox-preflight'||(!token&&!email))return null;
 if(!/^[a-f0-9]{64}$/.test(token)||!/^qa-[a-f0-9]{24}@example\.test$/.test(email))throw Error('Invalid isolated sandbox configuration');
 const matches=b=>b.email===email&&b.name==='Pimentel Stripe QA Fixture'&&b.phone==='6175550100'&&b.passengers==='2'&&b.tier==='luxury';
 async function request(route,body){
  const response=await fetcher(HOST+route,{method:'POST',redirect:'error',signal:AbortSignal.timeout(7500),
    headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)});
  if(!response.ok)throw Error('Isolated receiver unavailable: '+response.status);
  return response.json();
 }
 return {matches,async forward(service,booking){
  const result=await request('/qa/intake',{service,booking});
  if(result.stored!==true||result.reference!==booking.reference)throw Error('Unverified isolated receipt');
 },async capture(role,reference,to,subject,text){
  const result=await request('/qa/confirmation',{role,reference,to,subject,text});
  if(result.captured!==true)throw Error('Unverified confirmation capture');
 }};
}
module.exports={qaBridge};
