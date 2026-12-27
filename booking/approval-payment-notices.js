'use strict';
const {deriveCancellationGrant}=require('./approval-cancellation');
const {cancellationEmailText}=require('./approval-cancellation-link');
const {recoveryLink}=require('./approval-payment-recovery');
function emailText(claim,expectedLivemode,cancellationSecret){
 const b=claim.booking;
 const dollars=c=>'$'+(c/100).toFixed(2);
 const data=[claim.reference,b.name,b.from+' → '+b.to,b.date+' '+b.time+' (Boston)',...(b.returnDate?['Return / Regreso: '+b.returnDate+' '+b.returnTime+' (Boston)']:[])];
 let title,lines=[];
 if(claim.notice==='request_registered'){
  title='Request received / Solicitud recibida';
  lines=['Your card is registered securely. No payment has been collected. Your reservation is pending company approval.',
   'Tu tarjeta está registrada de forma segura. No se ha realizado ningún cobro. Tu reserva está pendiente de aprobación.',
   'Authorized total / Total autorizado: '+dollars(claim.amountCents)];
 }else if(claim.notice==='payment_confirmed'){
  if(claim.state!=='paid'||!claim.fulfilled||claim.amountReceivedCents!==claim.amountCents)throw Error('Unverified confirmation');
  title='Booking confirmed and paid / Reserva confirmada y pagada';
  lines=['Your reservation is confirmed and payment has been verified. / Tu reserva está confirmada y el pago verificado.',
   'Amount paid / Importe pagado: '+dollars(claim.amountReceivedCents)];
 }else if(claim.notice==='cancellation_confirmed'){
  title='Cancellation recorded / Cancelación registrada';
  lines=['Your cancellation has been recorded. If a payment or refund is still being reconciled, its outcome will be communicated separately.',
   'Tu cancelación ha sido registrada. Si un pago o reembolso está pendiente de verificación, informaremos el resultado por separado.'];
 }else if(claim.notice==='refund_confirmed'){
  if(!['refunded','partially_refunded'].includes(claim.state)||claim.amountRefundedCents<=0)throw Error('Unverified refund');
  title='Refund verified / Reembolso verificado';
  lines=['Refund issued / Reembolso emitido: '+dollars(claim.amountRefundedCents)];
 }else if(claim.notice==='payment_action_required'){
  title='Payment incomplete / Pago pendiente';
  lines=['Your payment was not completed. Your ride is not confirmed. Please contact us to resolve payment securely.',
   'Tu pago no se completó. El viaje no está confirmado. Resuelve el pago de forma segura.'];
  if(claim.recipient==='customer')lines.push('Complete your approved payment / Completa el pago aprobado:',recoveryLink({reference:claim.reference,secret:cancellationSecret,expectedLivemode}));
 }else throw Error('Unknown notice');
 if(claim.recipient==='customer'&&['request_registered','payment_confirmed'].includes(claim.notice)){
  const grant=deriveCancellationGrant(claim.reference,cancellationSecret);
  lines.push(cancellationEmailText({reference:claim.reference,token:grant.token,expectedLivemode}));
 }
 return {subject:title+' — '+claim.reference,text:[...lines,...data,'Pimentel Transportation LLC · +1 617-518-8281'].join('\n\n')};
}
function createApprovalNoticeHandler({remote,coordinator,expectedLivemode,cancellationSecret,notificationEmail,sendEmail}){
 if(!remote||!coordinator||typeof expectedLivemode!=='boolean'||typeof cancellationSecret!=='string'||Buffer.byteLength(cancellationSecret)<32||
  typeof sendEmail!=='function'||typeof notificationEmail!=='string')throw Error('Approval notices configured incorrectly');
 const grant=reference=>deriveCancellationGrant(reference,cancellationSecret);
 async function deliver(reference,notice){
  let failure;
  for(const recipient of ['customer','admin']){
   const claim=await remote.claimNotice(reference,notice,recipient);
   if(!claim)continue;
   try{
    const message=emailText(claim,expectedLivemode,cancellationSecret),customer=recipient==='customer';
    await sendEmail({...message,to:customer?claim.booking.email:notificationEmail,replyTo:customer?notificationEmail:claim.booking.email,
     idempotencyKey:claim.idempotencyKey,paidRetry:false});
    if(!await remote.completeNotice(reference,notice,recipient,'sent'))throw Error('Notice acknowledgement not recorded');
   }catch(e){await remote.completeNotice(reference,notice,recipient,'unknown').catch(()=>{});failure=e;}
  }
  if(failure)throw failure;
 }
 async function handleCardRegistered(result){
  const {reference}=result;
  await remote.registerCardNotice(reference,grant(reference).hash);
  await deliver(reference,'request_registered');
 }
 async function handlePaid(result){
  const {reference}=result;
  await remote.registerCardNotice(reference,grant(reference).hash);
  const fulfilled=await remote.fulfillPaid(reference);
  if(fulfilled?.fulfilled)await deliver(reference,'payment_confirmed');
  return fulfilled;
 }
 async function finishCancellation(reference,plan){
  if(!plan||!['cancel_without_payment','cancel_and_refund','cancel_and_reconcile'].includes(plan.action))return plan;
  // A committed cancellation must never be presented as failed merely because
  // a notice or subsequent processor reconciliation is temporarily unavailable.
  try{await deliver(reference,'cancellation_confirmed');}catch{}
  if(['cancel_and_refund','cancel_and_reconcile'].includes(plan.action)){
   try{const refund=await coordinator.reconcileCancellation(reference);if(['refunded','partially_refunded'].includes(refund.state))await deliver(reference,'refund_confirmed');}catch{}
  }
  return {...plan,status:'request_received'};
 }
 async function requestCancellation(reference,token){
  return finishCancellation(reference,await remote.requestCancellation(reference,token));
 }
 async function requestCompanyCancellation(reference,adminId){
  return finishCancellation(reference,await remote.requestCompanyCancellation(reference,adminId));
 }
 async function handleOutcome(result){
  if(result.state==='paid')return handlePaid(result);
  if(result.state==='customer_action_required')return deliver(result.reference,'payment_action_required');
  if(['cancellation_pending','refund_pending'].includes(result.state)){
   const refund=await coordinator.reconcileCancellation(result.reference);
   if(['refunded','partially_refunded'].includes(refund.state))await deliver(result.reference,'refund_confirmed');
  }
 }
 return {handleCardRegistered,handlePaid,handleOutcome,requestCancellation,requestCompanyCancellation,previewCancellation:remote.previewCancellation,deliver};
}
module.exports={createApprovalNoticeHandler,emailText};
