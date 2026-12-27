'use strict';
const refOK=value=>typeof value==='string'&&/^PT-[A-Z0-9-]{8,64}$/.test(value);
const tokenOK=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value);
function cancellationLink({reference,token,expectedLivemode}){
 if(typeof expectedLivemode!=='boolean'||!refOK(reference)||!tokenOK(token))throw Error('Invalid cancellation capability');
 const root=expectedLivemode?'https://loeski01.github.io/PimentelTransportationLLC-/cancelar-reserva.html':'https://pimentel-stripe-sandbox-preflight.onrender.com/cancelar-reserva.html';
 return root+'#'+new URLSearchParams({reference,token}).toString();
}
function cancellationEmailText(input){
 return ['Need to cancel? Use the secure link below to review your applicable refund before confirming.',
  '¿Necesitas cancelar? Usa este enlace seguro para revisar el reembolso que corresponda antes de confirmar.',
  cancellationLink(input),
  'For help / Para asistencia: +1 617-518-8281'].join('\n');
}
module.exports={cancellationLink,cancellationEmailText};
