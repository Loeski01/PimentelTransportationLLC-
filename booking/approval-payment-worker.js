'use strict';
// Bounded durable reconciliation. This never invents a new approval, never
// retries an uncertain email transmission, and never creates a new intent
// after an uncertain creation claim.
function createApprovalWorker({remote,coordinator,handler,logger=()=>{}}){
 let running=false;
 async function run(){
  if(running)return {skipped:true};
  running=true;let checked=0,failures=0;
  try{
   for(const reference of await remote.claimReconcileBatch()){
    try{
     const result=await coordinator.reconcileKnown(reference);
     if(result.state==='card_registered')await handler.handleCardRegistered(result);
     else await handler.handleOutcome(result);
     if(result.cancellationRequestedAt)await handler.deliver(reference,'cancellation_confirmed');
     if(['refunded','partially_refunded'].includes(result.state))await handler.deliver(reference,'refund_confirmed');
     checked++;
    }catch{failures++;} // No contact details, token or processor secrets in logs.
   }
   logger({checked,failures});return {checked,failures};
  }finally{running=false;}
 }
 return {run};
}
module.exports={createApprovalWorker};
