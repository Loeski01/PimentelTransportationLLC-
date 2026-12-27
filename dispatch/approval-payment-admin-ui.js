/* Private admin panel extension. No Stripe tokens or customer payment details
 * are exposed to the browser. A paid status does not imply fulfillment. */
(function(){
 'use strict';
 const labels={
  card_registered:'Tarjeta registrada · sin cobro todavía',
  approved_pending_payment:'Aprobada · cobro en proceso',
  pending_verification:'Cobro pendiente de verificación',
  customer_action_required:'Pago no completado · se requiere acción del cliente',
  paid:'Pago verificado · confirmar estado del despacho',
  cancellation_pending:'Cancelación pendiente de conciliación',
  refund_pending:'Reembolso pendiente',
  refunded:'Reembolso completo verificado',
  partially_refunded:'Reembolso parcial verificado',
  cancelled:'Cancelada',expired:'Vencida'
 };
 const statusLabel=state=>labels[state]||'Estado por verificar';
 function timeLabel(date,time){
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(date||''),c=/^([01]\d|2[0-3]):([0-5]\d)$/.exec(time||'');
  if(!m||!c)return 'Horario por verificar';
  const h=Number(c[1]);
  return m[3]+'/'+m[2]+'/'+m[1]+' · '+(h%12||12)+':'+c[2]+' '+(h>=12?'PM':'AM')+' (Boston)';
 }
 function mount({section,container,manualSection,manualContainer,message,refresh,doc=document,fetchImpl=fetch,confirmImpl=confirm}){
  const make=(tag,text)=>{const e=doc.createElement(tag);e.textContent=text;return e;};
  async function loadManual(){
   if(!manualSection||!manualContainer)return;
   const r=await fetchImpl('/approval-manual-admin/inbox',{cache:'no-store',credentials:'same-origin'});
   if(!r.ok)throw Error('No se pudo verificar la bandeja de cotizaciones.');
   const {quotes}=await r.json();if(!Array.isArray(quotes))throw Error('Cotizaciones no verificables.');
   manualContainer.replaceChildren();manualSection.hidden=!quotes.length;
   for(const q of quotes){
    if(!/^PT-Q-[A-F0-9]{24}$/.test(q.reference))continue;
    const card=make('section','');card.className='booking';
    const labels={pending_quote:'Pendiente de cotización · sin cobro',quoted:'Cotización enviada para autorización · sin cobro',converted:'Cotización aceptada · revisar bandeja de tarjeta',expired:'Vencida',cancelled:'Cancelada'};
    card.append(make('h3',q.reference),make('p',q.passenger_name+' · '+timeLabel(q.pickup_date,q.pickup_time)),make('p',q.pickup_address+' → '+q.destination_address),make('p',q.tier),make('p',labels[q.status]||'Estado por verificar'));
    if(q.total_cents!=null)card.append(make('p','Total cotizado: $'+(Number(q.total_cents)/100).toFixed(2)));
    if(q.status==='pending_quote'){
     const input=make('input','');input.type='number';input.min='0.01';input.step='0.01';input.placeholder='Tarifa de viaje USD (sin sillas ni propina)';
     input.setAttribute('aria-label','Tarifa de viaje sin sillas ni propina');
     const button=make('button','Guardar y enviar cotización');
     button.onclick=async()=>{
      const cents=Math.round(Number(input.value)*100),seat=Number(q.seat_fee_cents||0),tip=Number(q.tip_percent||0)?Math.round((cents+seat)*Number(q.tip_percent)/100):Number(q.tip_cents||0);
      if(!/^\d+(\.\d{1,2})?$/.test(input.value)||cents<1||!Number.isSafeInteger(cents+seat+tip)){message.textContent='Escribe una tarifa válida.';return;}
      if(!confirmImpl('¿Enviar al cliente el total de $'+((cents+seat+tip)/100).toFixed(2)+'? No se realizará ningún cobro.'))return;
      button.disabled=true;
      try{
       const response=await fetchImpl('/approval-manual-admin/'+q.reference+'/issue',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({baseFareCents:cents,confirmQuote:true})});
       if(!response.ok)throw Error('Cotización no verificada; actualiza antes de reintentar.');
       const data=await response.json();if(data.reference!==q.reference||data.totalCents!==cents+seat+tip)throw Error('Importe no verificado.');
       await loadManual();message.textContent='Cotización registrada. El cliente debe autorizar la tarjeta; no se ha cobrado.';
      }catch(e){message.textContent=e.message;button.disabled=false;}
     };
     card.append(input,button);
    }
    manualContainer.append(card);
   }
  }
  async function load(){
   const r=await fetchImpl('/approval-payment-admin/inbox',{cache:'no-store',credentials:'same-origin'});
   if(r.status===404){section.hidden=true;return;}
   if(!r.ok)throw Error('No se pudo verificar la bandeja de pagos.');
   const {bookings}=await r.json();
   if(!Array.isArray(bookings))throw Error('Bandeja de pagos no verificable.');
   container.replaceChildren();
   section.hidden=bookings.length===0;
   for(const b of bookings){
    if(!/^PT-A-[A-F0-9]{24}$/.test(b.reference)||!Number.isSafeInteger(b.amount_cents))continue;
    const card=make('section','');card.className='booking';
    const total='$'+(b.amount_cents/100).toFixed(2);
    card.append(make('h3',b.reference),make('p',b.passenger_name+' · '+timeLabel(b.pickup_date,b.pickup_time)),
      make('p',b.pickup_address+' → '+b.destination_address),
      make('p','Servicio: '+b.booking_kind+' · '+b.tier+' · '+b.passengers+' pasajeros'),
      make('p','Importe autorizado por el cliente: '+total),make('p',b.state==='paid'&&b.fulfilled?'Pago verificado · Viaje confirmado en despacho':statusLabel(b.state)));
    if(b.return_date)card.append(make('p','Regreso: '+timeLabel(b.return_date,b.return_time)));
    if(b.state==='card_registered'||['approved_pending_payment','pending_verification'].includes(b.state)){
     const first=b.state==='card_registered';
     const label=first?'Aceptar y cobrar '+total:'Verificar cobro existente';
     const button=make('button',label);
     button.onclick=async()=>{
      if(!confirmImpl(first?'¿Aceptar y cobrar '+total+' a '+b.passenger_name+'?':'¿Verificar el resultado del cobro existente?'))return;
      button.disabled=true;
      try{
       const response=await fetchImpl('/approval-payment-admin/'+encodeURIComponent(b.reference)+'/approve',{
         method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmCharge:true})});
       if(!response.ok)throw Error('Resultado no verificado. Actualiza antes de volver a intentar.');
       const result=await response.json();
       if(result.reference!==b.reference)throw Error('Respuesta no verificable.');
       await load();
       message.textContent=statusLabel(result.state);
      }catch(e){message.textContent=e.message;await load().catch(()=>{});}
     };
     card.append(button);
    }
    if(['card_registered','approved_pending_payment','pending_verification','customer_action_required','paid'].includes(b.state)){
     const cancel=make('button','Cancelar reserva por la compañía');
     cancel.onclick=async()=>{
      if(!confirmImpl('¿Cancelar esta reserva por decisión de la compañía? Según nuestra política se devolverá el 100% de cualquier pago verificado.'))return;
      cancel.disabled=true;
      try{
       const response=await fetchImpl('/approval-payment-admin/'+encodeURIComponent(b.reference)+'/cancel-company',{method:'POST',credentials:'same-origin',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmCompanyCancellation:true})});
       if(!response.ok)throw Error('Resultado de cancelación no verificado. Actualiza antes de reintentar.');
       const result=await response.json();if(result.reference!==b.reference)throw Error('Respuesta no verificable.');
       await load();
       message.textContent=result.action==='manual_review'?'El servicio puede haber comenzado; requiere revisión manual.':
        ['cancel_without_payment','cancel_and_refund','cancel_and_reconcile'].includes(result.action)?'Cancelación registrada. Cualquier reembolso se verifica por separado.':'Comprueba el estado de la reserva.';
      }catch(e){message.textContent=e.message;await load().catch(()=>{});}
     };
     card.append(cancel);
    }
    container.append(card);
   }
   await loadManual();
  }
  refresh.addEventListener('click',()=>load().catch(e=>message.textContent=e.message));
  return load;
 }
 if(typeof module!=='undefined')module.exports={mount,timeLabel,statusLabel};
 else window.PimentelApprovalAdmin={mount};
})();
