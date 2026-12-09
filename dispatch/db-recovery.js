const transientDatabaseCodes=new Set(['57P01','57P02','57P03','08000','08001','08003','08006','ECONNREFUSED','ECONNRESET','ETIMEDOUT','EPIPE','EAI_AGAIN','53300']);
async function startWithRetry(startDispatch, sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
 for(let attempt=1;;attempt++){
  try{await startDispatch();return}
  catch(err){
   if(attempt>=8||!transientDatabaseCodes.has(err.code))throw err;
   const delay=Math.min(30000,1000*2**(attempt-1));
   console.warn('Dispatch database temporarily unavailable; retrying:',err.code,attempt,delay);
   await sleep(delay);
  }
 }
}

module.exports={startWithRetry};
