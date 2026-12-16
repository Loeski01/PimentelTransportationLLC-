'use strict';

const TYPES = new Map([
 ['Rear-facing', 'A contramarcha'],
 ['Forward-facing harness', 'Hacia delante con arnés'],
 ['Booster', 'Elevador'],
 ['Not sure', 'Por adecuar a las medidas']
]);

function childSeatDetails(input, {service, tier, passengers}) {
 if (input === undefined) return {feeCents:0, note:''};
 const invalid = () => { throw new RangeError('Invalid child seat selection. / Revisa la selección de sillas infantiles.'); };
 const capacity = tier === 'sedan' ? 4 : 6;
 const count = Number(passengers);
 if (!input || !Number.isSafeInteger(count) || count < 2 || count > capacity ||
     !Array.isArray(input.seats) || input.seats.length < 1 || input.seats.length >= count) invalid();
 const legs = service === 'round_trip' ? input.legs : 'outbound';
 if (!['both', 'outbound', 'return'].includes(legs)) invalid();
 function measurement(value) {
  if (typeof value !== 'string' || value.trim().length > 24 || !/\d/.test(value) || /[\u0000-\u001f\u007f]/.test(value)) invalid();
  return value.trim();
 }
 const lines = input.seats.map((s, i) => {
  if (!s || !TYPES.has(s.type)) invalid();
  return (i+1)+'. '+s.type+' / '+TYPES.get(s.type)+' · Age/Edad: '+measurement(s.age)+
    ' · Weight/Peso: '+measurement(s.weight);
 });
 const feeCents = 2000 * lines.length * (legs === 'both' ? 2 : 1);
 const perLeg = lines.join('\n');
 return {feeCents, note:[
  'Child seats included / Sillas incluidas: '+({
   both:'Outbound and return / Ida y regreso',
   outbound:service === 'round_trip'?'Outbound / Ida':'This service / Este servicio',
   return:'Return / Regreso'
  })[legs]+' · $'+(feeCents/100).toFixed(2), perLeg].join('\n'),
  outbound:legs === 'return' ? undefined : perLeg, inbound:legs === 'outbound' ? undefined : perLeg};
}
module.exports = {childSeatDetails};
