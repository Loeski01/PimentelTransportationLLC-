'use strict';

const {createPublicKey,verify}=require('node:crypto');
const {rateLimit}=require('express-rate-limit');

const PATH='/dispatch/integrations/pickup-agenda/v1';
const CONTEXT='pimentel-pickup-agenda/v1';
const MAX_CLOCK_SKEW=60;
const LIMIT=500;
const ACTIVE=['pending','approved','assigned','accepted'];

function signedMessage(timestamp){
  return Buffer.from(CONTEXT+'\nGET\n'+PATH+'\n'+timestamp,'utf8');
}

function parseKey(encoded){
  if(typeof encoded!=='string'||!/^[A-Za-z0-9_-]{59}$/.test(encoded))return null;
  try{
    const der=Buffer.from(encoded,'base64url');
    if(der.toString('base64url')!==encoded)return null;
    const key=createPublicKey({key:der,format:'der',type:'spki'});
    return key.asymmetricKeyType==='ed25519'?key:null;
  }catch{return null;}
}

function validSignature(header,key,now){
  if(!key||typeof header!=='string')return false;
  const parsed=/^Agenda-v1 ([0-9]{10})\.([A-Za-z0-9_-]{86})$/.exec(header);
  if(!parsed||Math.abs(Math.floor(now/1000)-Number(parsed[1]))>MAX_CLOCK_SKEW)return false;
  const signature=Buffer.from(parsed[2],'base64url');
  if(signature.toString('base64url')!==parsed[2])return false;
  return verify(null,signedMessage(parsed[1]),key,signature);
}

function mountPickupAgenda(app,{db,encodedKey,now=Date.now}){
  // Fail closed without breaking normal dispatch if configuration is absent.
  const key=parseKey(encodedKey);
  if(!key)return false;
  app.all(PATH,
    (req,res,next)=>{res.set('Cache-Control','private, no-store');next();},
    rateLimit({windowMs:60_000,limit:30,standardHeaders:'draft-7',legacyHeaders:false}),
    async(req,res,next)=>{
      if(req.method!=='GET')return res.sendStatus(405);
      if(req.originalUrl!==PATH)return res.sendStatus(400);
      const checkedAt=now();
      if(!validSignature(req.get('authorization'),key,checkedAt))return res.sendStatus(401);
      try{
        const start=new Date(checkedAt),through=new Date(checkedAt+30*24*60*60*1000);
        const {rows}=await db.query(
          `SELECT id::text AS id,pickup_at,status FROM dispatch_trips
            WHERE pickup_at > $1::timestamptz AND pickup_at <= $2::timestamptz
              AND status=ANY($3::text[]) AND arrived_at IS NULL
            ORDER BY pickup_at,id LIMIT $4`,[start,through,ACTIVE,LIMIT+1]);
        // Never turn a partial result into false cancellations in the client.
        if(rows.length>LIMIT)return res.status(503).json({error:'Agenda capacity exceeded'});
        return res.json({version:1,asOf:start.toISOString(),through:through.toISOString(),
          trips:rows.map(row=>({id:String(row.id),pickupAt:new Date(row.pickup_at).toISOString(),status:row.status}))});
      }catch(e){return next(e);}
    });
  return true;
}
module.exports={mountPickupAgenda,PATH,signedMessage};
