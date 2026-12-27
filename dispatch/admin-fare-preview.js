'use strict';
const {tripStops}=require('./trip-stops');
const {calculateHourlyBooking}=require('../booking/hourly-pricing');
const WEBSITE='https://pimenteltransportationllc.onrender.com';
const MAX_FARE_CENTS=10000000;
const FINAL_MINIMUM_CENTS=Object.freeze({luxury:7500,sedan:7500,cadillac:9000});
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
  let fareCents,discountCents, routeMiles;
  const readMiles=route=>[route?.miles,route?.distanceMiles,route?.distance_miles].find(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0);
  const stopsWereApplied=(actual,expected)=>{
    if(expected.length&&(!Array.isArray(actual)||actual.length!==expected.length||
      expected.some((stop,i)=>stop!==actual[i])))throw new FareInputError('La cotización con paradas no está disponible todavía. No se usó el precio de la ruta directa.');
  };
  let stops,returnStops;
  try{
   stops=tripStops(input.stops);
   returnStops=input.returnStops===undefined?[...stops].reverse():tripStops(input.returnStops);
  }catch{throw new FareInputError('Revisa las paradas: hasta cinco direcciones completas por trayecto.');}
  if(serviceType==='hourly'){
   if(!Number.isSafeInteger(durationMinutes))throw new FareInputError('Indica la duración del servicio.');
   let fare;
   try{fare=calculateHourlyBooking({hours:durationMinutes/60,tier});}
   catch{throw new FareInputError(tier!=='comfort'?'Esta categoría requiere al menos 3 horas, en incrementos de 15 minutos.':'La tarifa web de Comfort requiere al menos 2 horas, en incrementos de 15 minutos.');}
   discountCents=0;
   fareCents=money(fare.fareCents);
  }else{
   const from=clean(input.pickupAddress),to=clean(input.destinationAddress);
   if(!validAddress(from)||!validAddress(to))throw new FareInputError('Escribe las direcciones de recogida y destino (hasta 200 caracteres cada una).');
   if(serviceType==='transfer'){
    const result=await website('/api/quote',{from,to,tier,...(stops.length?{stops}:{})},signal);
    stopsWereApplied(result.stops,stops);
    routeMiles=readMiles(result);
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
    const sameEndpoints=returnFrom.toLowerCase()===to.toLowerCase()&&returnTo.toLowerCase()===from.toLowerCase();
    const hasStops=stops.length>0||returnStops.length>0;
    const one=await website('/api/round-trip-quote',{...schedule,from,to,
     ...(hasStops?{stops,returnStops,...(!sameEndpoints?{returnFrom,returnTo}:{})}:{})},signal);
    stopsWereApplied(one.stops??one.outbound?.stops,stops);
    if(sameEndpoints||hasStops){
     stopsWereApplied(one.returnStops??one.inbound?.stops??one.return?.stops,returnStops);
     if(!returnStops.length&&stops.length) {
      const quotedReturn=one.returnStops??one.inbound?.stops??one.return?.stops;
      if(!Array.isArray(quotedReturn)||quotedReturn.length!==0)throw new FareInputError('No se pudo verificar la ruta de regreso.');
     }
     fareCents=money(one.totalCents);discountCents=money(one.discountCents);
     const outMiles=readMiles(one.outbound), backMiles=readMiles(one.inbound??one.return);
     if(outMiles!==undefined&&backMiles!==undefined)routeMiles=outMiles+backMiles;
    }else{
     // For a different return route, the website supplies each chosen leg's
     // undiscounted transport and airport extras. Apply its round-trip rule once.
     const other=await website('/api/round-trip-quote',{...schedule,from:returnFrom,to:returnTo},signal);
     const outMiles=readMiles(one.outbound),backMiles=readMiles(other.outbound);
     if(outMiles!==undefined&&backMiles!==undefined)routeMiles=outMiles+backMiles;
     const sides=[one,other].map(x=>{
      const transport=money(x.outboundFareCents),total=money(x.outbound?.amount);
      if(total<transport||![0,10].includes(x.discountPercent))throw Error('Invalid fare breakdown');
      const noDiscount=tier!=='comfort'?
       ['logan_suv_flat','logan_suv_flat_with_detour','logan_road_mileage'].includes(x.outbound.pricingRule)||x.outbound.promotionExclusion==='suv_over_100_miles':
       x.discountPercent===0;
      const minimum = tier==='cadillac' && x.outbound.minimumFareCents===10000 ? 10000 : FINAL_MINIMUM_CENTS[tier];
      return {transport,total,noDiscount,minimum,discountEnabled:x.discountPercent===10};
     });
     const subtotal=sides[0].transport+sides[1].transport;
     discountCents=sides.some(s=>s.noDiscount||(tier==='sedan'&&!s.discountEnabled))?0:FINAL_MINIMUM_CENTS[tier]
      ?sides.reduce((sum,s)=>sum+Math.min(Math.round(s.transport*0.10),Math.max(0,s.transport-s.minimum)),0)
      :Math.round(subtotal*0.10);
     fareCents=money(sides[0].total+sides[1].total-discountCents);
    }
   }
  }
  return {fareCents,discountCents,currency:'usd',...((stops.length||(serviceType==='round_trip'&&returnStops.length))&&routeMiles!==undefined?{routeMiles}:{})};
 };
}
module.exports={createAdminFarePreview,FareInputError,parseFareCents};
