'use strict';

const {normalizeUsPhone}=require('./arrival-sms');

const ACTIONS=Object.freeze({
  'driver:accepted':'driver_accepted',
  'driver:rejected':'driver_rejected',
  on_my_way:'on_my_way',
  arrived_at_pickup:'arrived_at_pickup',
  'driver:started':'trip_started',
  'driver:completed':'trip_completed',
  'driver:no_show':'no_show'
});
const LABELS=Object.freeze({
  new_booking:'Nueva reserva',
  driver_accepted:'Conductor acepto',
  driver_rejected:'Conductor rechazo',
  on_my_way:'Conductor en camino',
  arrived_at_pickup:'Conductor llego',
  trip_started:'Viaje iniciado',
  trip_completed:'Viaje finalizado',
  no_show:'No-Show reportado'
});
const SCHEMA=`
  CREATE TABLE IF NOT EXISTS dispatch_admin_alert_settings (
    singleton BOOLEAN PRIMARY KEY CHECK(singleton),
    activated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
  );
  CREATE TABLE IF NOT EXISTS dispatch_admin_alert_outbox (
    source_key TEXT PRIMARY KEY,
    event_type TEXT NOT NULL CHECK (event_type IN (
      'new_booking','driver_accepted','driver_rejected','on_my_way','arrived_at_pickup',
      'trip_started','trip_completed','no_show')),
    reference TEXT NOT NULL,
    event_at TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sending','accepted','failed','unknown')),
    channel TEXT CHECK (channel IN ('whatsapp','sms')),
    provider_id TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
  );
  CREATE INDEX IF NOT EXISTS dispatch_admin_alert_queue_idx
    ON dispatch_admin_alert_outbox(event_at,source_key) WHERE status='queued';
`;

function readAlertConfig(env,{smoke=false}={}){
  if(!smoke&&env.DISPATCH_ADMIN_ALERTS_ENABLED!=='true')return null;
  const apiKey=env.BREVO_API_KEY;
  const recipient=normalizeUsPhone(env.DISPATCH_ADMIN_ALERT_RECIPIENT);
  const smsSender=env.DISPATCH_ADMIN_ALERT_SMS_SENDER;
  if(!apiKey || !recipient || !smsSender)throw new Error('Dispatch admin alerts require Brevo API key, SMS sender and US recipient');
  const whatsappSender=env.DISPATCH_ADMIN_ALERT_WA_SENDER;
  if(whatsappSender&&!/^[1-9]\d{7,14}$/.test(whatsappSender))throw new Error('Invalid dispatch WhatsApp sender format');
  let templates={};
  if(env.DISPATCH_ADMIN_ALERT_WA_TEMPLATES_JSON){
    try{templates=JSON.parse(env.DISPATCH_ADMIN_ALERT_WA_TEMPLATES_JSON);}catch{throw new Error('Invalid dispatch WhatsApp template configuration');}
    if(!templates||Array.isArray(templates)||typeof templates!=='object'||!whatsappSender||
       !Object.entries(templates).every(([event,id])=>Object.hasOwn(LABELS,event)&&Number.isSafeInteger(id)&&id>0)){
      throw new Error('Invalid dispatch WhatsApp sender or templates');
    }
  }
  const selected=env.DISPATCH_ADMIN_SMS_EVENTS;
  const alertEvents=selected===undefined?Object.keys(LABELS):[...new Set(selected.split(',').map(x=>x.trim()).filter(Boolean))];
  if(!alertEvents.length||!alertEvents.every(x=>Object.hasOwn(LABELS,x)))throw new Error('Invalid admin SMS event selection');
  return {apiKey,recipient,smsSender,whatsappSender,templates,alertEvents};
}

function makeTransport({apiKey,smsSender,whatsappSender,templates={},recipient,fetchImpl=globalThis.fetch}){
  if(!apiKey||!smsSender||!recipient||typeof fetchImpl!=='function')throw new Error('Incomplete admin alert transport');
  async function send(channel,path,body,diagnostic=false){
    let response;
    try{
      response=await fetchImpl('https://api.brevo.com/v3/'+path,{
        method:'POST',signal:AbortSignal.timeout(8000),
        headers:{'api-key':apiKey,Accept:'application/json','Content-Type':'application/json'},
        body:JSON.stringify(body)
      });
    }catch{return {channel,status:'unknown'};}
    if(!response.ok){
      // An explicit rejection is safe to fall back from. Never double-send after an ambiguous provider response.
      const result={channel,status:response.status>=400&&response.status<500&&response.status!==408?'failed':'unknown'};
      if(diagnostic){
        const error=await response.json().catch(()=>({}));
        const message=typeof error?.message==='string'?error.message:'';
        const reason=typeof error?.code==='string'?error.code:'';
        result.http=Number.isInteger(response.status)?response.status:null;
        result.reason=/ip address|allowlist|whitelist/i.test(message)?'ip_restriction':
          /not enough.*credit|insufficient.*credit|credit balance/i.test(message)?'sms_credits':
          /recipient|destination|phone number/i.test(message)?'recipient':
          /sender|toll.free/i.test(message)?'sender':
          /brand|organisationPrefix|organization prefix/i.test(message)?'brand':
          /^(?:unauthorized|permission_denied|invalid_parameter|missing_parameter|not_enough_credits|invalid_sender|not_found|method_not_allowed|duplicate_parameter|out_of_range)$/.test(reason)?reason:'unclassified';
      }
      return result;
    }
    const data=await response.json().catch(()=>({}));
    return {channel,status:'accepted',id:
      typeof data.messageId==='string'||typeof data.messageId==='number'?String(data.messageId).slice(0,100):null};
  }
  const sendSms=(content,diagnostic=false)=>send('sms','transactionalSMS/send',{
    type:'transactional',sender:smsSender.replace(/^\+(?=\d+$)/,''),recipient:recipient.slice(1),unicodeEnabled:false,content
  },diagnostic);
  const transport=async ({event_type,reference})=>{
    if(!Object.hasOwn(LABELS,event_type)||typeof reference!=='string'||!/^(?:[1-9]\d{0,18}|PT-[A-Z0-9-]{4,64})$/.test(reference)){
      throw new Error('Invalid admin alert event');
    }
    const templateId=templates[event_type];
    if(whatsappSender&&Number.isSafeInteger(templateId)&&templateId>0){
      const result=await send('whatsapp','whatsapp/sendMessage',{
        templateId,senderNumber:whatsappSender,contactNumbers:[recipient.slice(1)]
      });
      if(result.status!=='failed')return result;
    }
    return sendSms('Pimentel: '+LABELS[event_type]+' #'+reference+'. Revisa despacho.');
  };
  transport.smoke=()=>sendSms('Pimentel Transportation LLC: prueba interna de alertas de despacho. No es una reserva.',true);
  return transport;
}

// Each explicitly configured test has a durable claim before any provider call.
// It never creates bookings, touches trip state, or sends to a caller-supplied phone.
async function runSmsSmoke({db,transport,id}){
  if(!/^[a-z0-9][a-z0-9-]{7,48}$/.test(id))throw new Error('Invalid dispatch SMS test identifier');
  const key='sms-smoke:'+id;
  const claim=await db.query(`
    INSERT INTO dispatch_admin_alert_outbox (source_key,event_type,reference,event_at,status,channel)
    VALUES ($1,'new_booking','PT-INTERNAL-SMS-TEST',clock_timestamp(),'sending','sms')
    ON CONFLICT (source_key) DO NOTHING RETURNING source_key
  `,[key]);
  if(!claim.rows.length)return 'already_claimed';
  const result=await transport.smoke().catch(()=>({status:'unknown'}));
  const status=['accepted','failed','unknown'].includes(result.status)?result.status:'unknown';
  await db.query(`
    UPDATE dispatch_admin_alert_outbox SET status=$2,provider_id=$3,updated_at=clock_timestamp()
    WHERE source_key=$1 AND status='sending'
  `,[key,status,result.id??null]);
  return result.http?status+' (HTTP '+result.http+', '+result.reason+')':status;
}

const COLLECT_AUDIT=`
  INSERT INTO dispatch_admin_alert_outbox(source_key,event_type,reference,event_at)
  SELECT 'audit:'||a.id,($1::jsonb ->> a.action),a.trip_id::text,a.created_at
  FROM dispatch_trip_audit a JOIN dispatch_admin_alert_settings s ON s.singleton AND a.created_at>=s.activated_at
  WHERE a.actor_role='driver' AND a.trip_id IS NOT NULL AND a.action=ANY($2::text[])
    AND NOT EXISTS (SELECT 1 FROM dispatch_admin_alert_outbox o WHERE o.source_key='audit:'||a.id)
  ORDER BY a.created_at,a.id
  LIMIT 100 ON CONFLICT(source_key) DO NOTHING
`;
function collectBookings(table){
  return `
    INSERT INTO dispatch_admin_alert_outbox(source_key,event_type,reference,event_at)
    SELECT 'booking:'||b.reference,'new_booking',b.reference,b.created_at
    FROM ${table} b JOIN dispatch_admin_alert_settings s ON s.singleton AND b.created_at>=s.activated_at
    WHERE NOT EXISTS (SELECT 1 FROM dispatch_admin_alert_outbox o WHERE o.source_key='booking:'||b.reference)
    ORDER BY b.created_at,b.id
    LIMIT 100 ON CONFLICT(source_key) DO NOTHING
  `;
}
const CLAIM=`
  UPDATE dispatch_admin_alert_outbox o SET status='sending',updated_at=clock_timestamp()
  WHERE source_key=(
    SELECT source_key FROM dispatch_admin_alert_outbox WHERE status='queued' AND event_type=ANY($1::text[])
    ORDER BY event_at,source_key LIMIT 1 FOR UPDATE SKIP LOCKED
  ) RETURNING source_key,event_type,reference
`;

async function runOnce({db,transport,oneWay=false,roundTrip=false,alertEvents=Object.keys(LABELS)}){
  await db.query('INSERT INTO dispatch_admin_alert_settings(singleton) VALUES(TRUE) ON CONFLICT DO NOTHING');
  // Derive alerts only after the original audit or booking separately commits.
  // Outbox failures can't turn a passenger intake or driver status request into an error.
  const selected=new Set(alertEvents);
  const driverActions=Object.keys(ACTIONS).filter(action=>selected.has(ACTIONS[action]));
  const booking=selected.has('new_booking');
  const collectors=[
    ...(driverActions.length?[()=>db.query(COLLECT_AUDIT,[JSON.stringify(ACTIONS),driverActions])]:[]),
    ...(booking&&oneWay?[()=>db.query(collectBookings('booking_requests'))]:[]),
    ...(booking&&roundTrip?[()=>db.query(collectBookings('pt_customer_bookings'))]:[])
  ];
  const collection=await Promise.allSettled(collectors.map(collect=>collect()));
  // A killed worker might already have sent the provider request. Never automatically replay uncertain sends.
  await db.query(`
    UPDATE dispatch_admin_alert_outbox SET status='unknown',updated_at=clock_timestamp()
    WHERE status='sending' AND updated_at<clock_timestamp()-interval '2 minutes'
  `);
  for(let i=0;i<5;i++){
    const {rows:[event]}=await db.query(CLAIM,[alertEvents]);
    if(!event)break;
    const outcome=await transport(event).catch(()=>({status:'unknown'}));
    const status=['accepted','failed','unknown'].includes(outcome.status)?outcome.status:'unknown';
    await db.query(`
      UPDATE dispatch_admin_alert_outbox SET status=$2,channel=$3,provider_id=$4,updated_at=clock_timestamp()
      WHERE source_key=$1 AND status='sending'
    `,[event.source_key,status,outcome.channel??null,outcome.id??null]);
  }
  const rejected=collection.find(item=>item.status==='rejected');
  if(rejected)throw rejected.reason;
}
function startAdminAlerts(options){
  let running=false;
  async function tick(){
    if(running)return;
    running=true;
    try{await runOnce(options);}catch(error){console.error('Dispatch admin alert cycle failed:',error.code||error.name);}
    finally{running=false;}
  }
  const timer=setInterval(tick,15000);
  timer.unref();
  void tick();
  return ()=>clearInterval(timer);
}
module.exports={ACTIONS,LABELS,SCHEMA,readAlertConfig,makeTransport,runOnce,startAdminAlerts,runSmsSmoke};
