'use strict';
const {calculateHourlyBooking}=require('../booking/hourly-pricing');
const WEBSITE='https://pimenteltransportationllc.onrender.com';
const MAX_FARE_CENTS=10000000;
const parseFareCents=value=>Number.isSafeInteger(value)&&value>=0&&value<=MAX_FARE_CENTS;
const clean=value=>typeof value==='string'?value.trim():'';
const validAddress=value=>value.length>0&&value.length<=200;
const money=value=>{
 if(!parseFareCents(value))throw Error('Invalid quote amount');
 return value;
};
class FareInputError extends Error{}
const noRoute='No se pudo calcular con esas direcciones. Revísalas o escribe la tarifa manualmente.';
function createAdminFarePreview({request=globalThis.fetch}={}){
 async function website(path,body,signal){
  const r=await request(WEBSITE+path,{signal,redirect:'error',cache:'no-store',method:body?'POST':'GET',
   ...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
  if(r.status===400||r.status===422)throw new FareInputError(noRoute);
  if(!r.ok)throw Error('Website quote unavailable');
  return await r.json();
 }
 return async function quote(input){
  if(!input||typeof input!=='object')throw new FareInputError('Completa los datos de la cotización.');
  const {serviceType,tier,durationMinutes}=input;
  if(!['transfer','round_trip','hourly'].includes(serviceType)||!['luxury','comfort','cadillac','sedan'].includes(tier))
   throw new FareInputError('Elige el tipo de viaje y la categoría.');
  const signal=AbortSignal.timeout(22000);
  let fareCents,discountCents;
  if(serviceType==='hourly'){
   if(tier==='sedan')throw new FareInputError('La cotización de sedán está disponible para traslados, no por horas.');
   if(!Number.isSafeInteger(durationMinutes))throw new FareInputError('Indica la duración del servicio.');
   let fare;
   try{fare=calculateHourlyBooking({hours:durationMinutes/60,tier});}
   catch{throw new FareInputError(tier!=='comfort'?'La tarifa web de la SUV requiere al menos 3 horas, en incrementos de 15 minutos.':'La tarifa web de Comfort requiere al menos 2 horas, en incrementos de 15 minutos.');}
   const promotion=await website('/api/website-promotion',undefined,signal);
   if(typeof promotion.enabled!=='boolean')throw Error('Missing promotion status');
   discountCents=promotion.enabled?Math.round(fare.fareCents*0.10):0;
   fareCents=money(fare.fareCents-discountCents);
  }else{
   const from=clean(input.pickupAddress),to=clean(input.destinationAddress);
   if(!validAddress(from)||!validAddress(to))throw new FareInputError('Escribe las direcciones de recogida y destino (hasta 200 caracteres cada una).');
   if(serviceType==='transfer'){
    const result=await website('/api/quote',{from,to,tier},signal);
    fareCents=money(result.amount);discountCents=money(result.discountCents);
   }else{
    const pickupLocal=clean(input.pickupLocal),returnLocal=clean(input.returnLocal);
    const format=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
    if(!format.test(pickupLocal)||!format.test(returnLocal)||returnLocal<=pickupLocal)
     throw new FareInputError('Indica la fecha y hora de ida y un regreso posterior.');
    const returnFrom=clean(input.returnPickupAddress)||to,returnTo=clean(input.returnDestinationAddress)||from;
    if(!validAddress(returnFrom)||!validAddress(returnTo))throw new FareInputError('Revisa las direcciones de regreso (hasta 200 caracteres).');
    const [date,time]=pickupLocal.split('T'),[returnDate,returnTime]=returnLocal.split('T');
    const schedule={date,time,returnDate,returnTime,tier};
    const one=await website('/api/round-trip-quote',{...schedule,from,to},signal);
    if(returnFrom.toLowerCase()===to.toLowerCase()&&returnTo.toLowerCase()===from.toLowerCase()){
     fareCents=money(one.totalCents);discountCents=money(one.discountCents);
    }else{
     // For a different return route, the website supplies each chosen leg's
     // undiscounted transport and airport extras. Apply its round-trip rule once.
     const other=await website('/api/round-trip-quote',{...schedule,from:returnFrom,to:returnTo},signal);
     const sides=[one,other].map(x=>{
      const transport=money(x.outboundFareCents),total=money(x.outbound?.amount);
      if(total<transport||![0,10].includes(x.discountPercent))throw Error('Invalid fare breakdown');
      const noDiscount=tier!=='comfort'?
       x.outbound.pricingRule==='logan_suv_flat'||x.outbound.promotionExclusion==='suv_over_100_miles':
       x.discountPercent===0;
      return {transport,total,noDiscount,discountEnabled:x.discountPercent===10};
     });
     const subtotal=sides[0].transport+sides[1].transport;
     discountCents=sides.some(s=>s.noDiscount||(tier==='sedan'&&!s.discountEnabled))?0:tier==='sedan'
      ?sides.reduce((sum,s)=>sum+Math.min(Math.round(s.transport*0.10),Math.max(0,s.transport-7500)),0)
      :Math.round(subtotal*0.10);
     fareCents=money(sides[0].total+sides[1].total-discountCents);
    }
   }
  }
  return {fareCents,discountCents,currency:'usd'};
 };
}
module.exports={createAdminFarePreview,FareInputError,parseFareCents};
