const transientDatabaseCodes=new Set(['57P01','57P02','57P03','08000','08001','08003','08006','ECONNREFUSED','ECONNRESET','ETIMEDOUT','EPIPE','EAI_AGAIN','53300']);
const isTransient=err=>transientDatabaseCodes.has(err.code)||(!err.code&&/^(Connection terminated unexpectedly|timeout exceeded when trying to connect)$/.test(err.message||''));
async function startWithRetry(startDispatch, sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 for(let attempt=1;;attempt++){
  try{await startDispatch();return}
  catch(err){
   if(attempt>=8||!isTransient(err))throw err;
   const delay=Math.min(30000,1000*2**(attempt-1));
   console.warn('Dispatch database temporarily unavailable; retrying:',err.code||err.name,attempt,delay);
   await sleep(delay);
  }
 }
}
module.exports={startWithRetry};
