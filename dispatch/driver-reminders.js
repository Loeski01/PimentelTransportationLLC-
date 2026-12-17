'use strict';

// Independently gated; no dependency on the passenger or administrator send flow.
const {normalizeUsPhone}=require('./arrival-sms');
const SCHEMA=`
CREATE TABLE IF NOT EXISTS dispatch_driver_reminder_opt_in (
  driver_id BIGINT PRIMARY KEY REFERENCES dispatch_drivers(id),
  phone TEXT CHECK (phone ~ '^[+][1][0-9]{10}$'),
  consent_recorded_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT driver_reminder_phone_consent CHECK ((phone IS NULL) = (consent_recorded_at IS NULL))
);
CREATE TABLE IF NOT EXISTS dispatch_driver_reminder_delivery (
  trip_id BIGINT NOT NULL REFERENCES dispatch_trips(id) ON DELETE CASCADE,
  driver_id BIGINT NOT NULL REFERENCES dispatch_drivers(id),
  pickup_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('claimed','accepted','failed','unknown','skipped')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (trip_id,driver_id,pickup_at)
);
`;

// Poll every 10 seconds with a one-minute grace period. Do not backfill after downtime
// or when a driver accepts less than 59 minutes before pickup.
const DUE_CONDITION=`t.status='accepted' AND t.arrived_at IS NULL
  AND d.active AND c.phone IS NOT NULL AND c.consent_recorded_at IS NOT NULL
  AND t.pickup_at <= statement_timestamp() + interval '60 minutes'
  AND t.pickup_at > statement_timestamp() + interval '59 minutes'`;
const CLAIM=`
  INSERT INTO dispatch_driver_reminder_delivery(trip_id,driver_id,pickup_at,status)
  SELECT t.id,t.driver_id,t.pickup_at,'claimed'
  FROM dispatch_trips t
  JOIN dispatch_drivers d ON d.id=t.driver_id
  JOIN dispatch_driver_reminder_opt_in c ON c.driver_id=d.id
  WHERE ${DUE_CONDITION}
  AND NOT EXISTS (
    SELECT 1 FROM dispatch_driver_reminder_delivery n
    WHERE n.trip_id=t.id AND n.driver_id=t.driver_id AND n.pickup_at=t.pickup_at
  )
  ORDER BY t.pickup_at,t.id LIMIT 1
  ON CONFLICT DO NOTHING RETURNING trip_id,driver_id,pickup_at::text AS pickup_at
`;
const FRESH=`
  SELECT c.phone,t.pickup_at
  FROM dispatch_trips t
  JOIN dispatch_drivers d ON d.id=t.driver_id
  JOIN dispatch_driver_reminder_opt_in c ON c.driver_id=d.id
  WHERE t.id=$1 AND t.driver_id=$2 AND t.pickup_at=$3::timestamptz
    AND ${DUE_CONDITION}
  FOR UPDATE OF t,d,c SKIP LOCKED
`;
const FINALIZE=`
  UPDATE dispatch_driver_reminder_delivery SET status=$4,updated_at=clock_timestamp()
  WHERE trip_id=$1 AND driver_id=$2 AND pickup_at=$3::timestamptz AND status='claimed'
`;
const VALID_ID=/^[1-9][0-9]{0,17}$/;
const bostonTime=new Intl.DateTimeFormat('en-US',{
  timeZone:'America/New_York',hour:'numeric',minute:'2-digit',hour12:true
});

function config(env){
  const enabled=env.DISPATCH_DRIVER_REMINDERS_ENABLED==='true';
  const enrollment=enabled||env.DISPATCH_DRIVER_REMINDER_ENROLLMENT_ENABLED==='true';
  if(!enrollment)return null;
  const sender=normalizeUsPhone(env.DISPATCH_DRIVER_REMINDER_SMS_SENDER);
  return {enabled,enrollment,apiKey:env.BREVO_API_KEY,sender};
}

function makeSender({apiKey,sender,fetchImpl=globalThis.fetch,testOnly=false}){
  if(!apiKey||!sender||normalizeUsPhone(sender)!==sender||typeof fetchImpl!=='function')
    throw new Error('Driver reminder sender not configured');
  return async ({phone,pickupAt})=>{
    const recipient=normalizeUsPhone(phone);
    const pickup=new Date(pickupAt);
    if(!recipient||!Number.isFinite(pickup.getTime()))throw new Error('Invalid driver reminder');
    const content=(testOnly?'TEST ONLY. ':'')+'Pimentel Transportation: You have a trip scheduled for '+bostonTime.format(pickup)+' (Boston time). Open Dispatch for details.';
    const response=await fetchImpl('https://api.brevo.com/v3/transactionalSMS/send',{
      method:'POST',signal:AbortSignal.timeout(7500),
      headers:{'api-key':apiKey,Accept:'application/json','Content-Type':'application/json'},
      body:JSON.stringify({sender:sender.slice(1),recipient:recipient.slice(1),type:'transactional',unicodeEnabled:false,content})
    });
    if(response.ok)return 'accepted';
    return response.status>=400&&response.status<500&&response.status!==408?'failed':'unknown';
  };
}

async function sendNext({db,send,beforeRecheck=async()=>{}}){
  const {rows:[claimed]}=await db.query(CLAIM);
  if(!claimed)return null;
  const key=[claimed.trip_id,claimed.driver_id,claimed.pickup_at];
  await beforeRecheck(claimed);
  const client=await db.connect();
  try{
    await client.query('BEGIN');
    // Keep the current assignment, schedule, active driver, and consent row locked
    // until the short provider call returns. Concurrent edits cannot commit between
    // recheck and dispatch; an already-locked candidate is safely skipped.
    const {rows:[current]}=await client.query(FRESH,key);
    let status='skipped';
    if(current){
      try{status=await send({phone:current.phone,pickupAt:current.pickup_at});}
      catch{status='unknown';}
      if(!['accepted','failed','unknown'].includes(status))status='unknown';
    }
    await client.query(FINALIZE,[...key,status]);
    await client.query('COMMIT');
    return status;
  }catch(error){
    await client.query('ROLLBACK').catch(()=>{});
    throw error; // The committed unique claim still suppresses retries after an uncertain send.
  }finally{client.release();}
}

function start({db,send,logger=console}){
  let running=false;
  const tick=async()=>{
    if(running)return;
    running=true;
    try{
      await db.query(`UPDATE dispatch_driver_reminder_delivery SET status='unknown',updated_at=clock_timestamp()
        WHERE status='claimed' AND updated_at < clock_timestamp()-interval '2 minutes'`);
      for(let i=0;i<10;i++){
        const status=await sendNext({db,send});
        if(status===null)break;
        if(status==='failed'||status==='unknown')logger.error('Driver reminder SMS not confirmed:',status);
      }
    }catch(error){logger.error('Driver reminder cycle failed:',error.code||error.name);}
    finally{running=false;}
  };
  const timer=setInterval(tick,10000);
  timer.unref();
  void tick();
  return ()=>clearInterval(timer);
}

function mount(app,{db,requireAdmin,requireDriver}){
  const ADMIN='/dispatch/admin/driver-reminders';
  const noStore=res=>res.set('Cache-Control','no-store');
  app.get(ADMIN,requireAdmin,async(_req,res,next)=>{
    try{
      const q=await db.query(`SELECT d.id,d.display_name,d.active,c.phone,c.consent_recorded_at
        FROM dispatch_drivers d LEFT JOIN dispatch_driver_reminder_opt_in c ON c.driver_id=d.id
        ORDER BY d.display_name,d.id`);
      noStore(res).json(q.rows);
    }catch(error){next(error);}
  });
  app.put(ADMIN+'/:id',requireAdmin,async(req,res,next)=>{
    const {id}=req.params;
    const phone=normalizeUsPhone(req.body?.phone);
    if(!VALID_ID.test(id)||typeof req.body?.phone!=='string'||req.body.phone.length>30||
      !/^\+?[0-9 ()-]+$/.test(req.body.phone)||!phone||req.body?.consentConfirmed!==true)
      return noStore(res).status(400).json({error:'Número válido de EE. UU. y consentimiento expreso requeridos.'});
    try{
      const saved=await db.query(`
        INSERT INTO dispatch_driver_reminder_opt_in(driver_id,phone,consent_recorded_at)
        SELECT id,$2,clock_timestamp() FROM dispatch_drivers WHERE id=$1 AND active
        ON CONFLICT(driver_id) DO UPDATE SET phone=excluded.phone,
          consent_recorded_at=excluded.consent_recorded_at,updated_at=clock_timestamp()
        RETURNING driver_id
      `,[id,phone]);
      if(!saved.rowCount)return noStore(res).sendStatus(404);
      noStore(res).json({enabled:true});
    }catch(error){next(error);}
  });
  const revoke=async(id,res,next)=>{
    try{
      await db.query(`UPDATE dispatch_driver_reminder_opt_in SET phone=NULL,consent_recorded_at=NULL,
        updated_at=clock_timestamp() WHERE driver_id=$1`,[id]);
      noStore(res).json({enabled:false});
    }catch(error){next(error);}
  };
  app.delete(ADMIN+'/:id',requireAdmin,(req,res,next)=>{
    if(!VALID_ID.test(req.params.id))return noStore(res).sendStatus(400);
    return revoke(req.params.id,res,next);
  });
  app.get('/dispatch/driver/reminders',requireDriver,async(req,res,next)=>{
    try{
      const q=await db.query(`SELECT (phone IS NOT NULL AND consent_recorded_at IS NOT NULL) AS enabled
        FROM dispatch_driver_reminder_opt_in WHERE driver_id=$1`,[req.driver.id]);
      noStore(res).json({enabled:q.rows[0]?.enabled===true});
    }catch(error){next(error);}
  });
  app.delete('/dispatch/driver/reminders',requireDriver,(req,res,next)=>revoke(req.driver.id,res,next));
}

module.exports={SCHEMA,config,makeSender,sendNext,start,mount};
