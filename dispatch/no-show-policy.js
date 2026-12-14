'use strict';
const STANDARD_WAIT_MINUTES=15;
const AIRPORT_WAIT_MINUTES=60;
const WAIT_MS=STANDARD_WAIT_MINUTES*60000;

// Classify the pickup only. Use the same patterns in PostgreSQL and JS;
// hotel pickups and street addresses bearing "Airport" are not terminals.
const NON_AIRPORT='(^|[^a-z0-9])(hotel|hotels|inn|suites|hilton|marriott|hyatt|sheraton|embassy suites|courtyard|residence inn|doubletree|holiday inn|motel)([^a-z0-9]|$)';
const AIRPORT='(^|[^a-z0-9])(airport(?![ .,-]+(r(d|oad)|st(reet)?|ave(nue)?|blvd|boulevard|dr(ive)?|way|plaza|business park)([^a-z0-9]|$))|aeropuerto|airfield|aerodrome|logan terminal|logan international|boston logan|t[ .-]*f[ .-]*green|manchester-boston regional|bradley international)([^a-z0-9]|$)|^[[:space:]]*(bos|kbos|pvd|kpvd|mht|kmht|bdl|kbdl|orh|korh|jfk|kjfk|lga|klga|ewr|kewr|hpn|khpn|bvy|bed|ash|pwm)([[:space:]]|[,().-])*($|terminal([^a-z0-9]|$)|arrival|departure)|^[[:space:]]*terminal[[:space:]]+[a-e]([[:space:]]|[,.(-])*($|boston|logan|bos)([^a-z0-9]|$)|(^|[^a-z0-9])1[[:space:]]+harborside[[:space:]]+(dr[.]?|drive)([[:space:]]|,)+(east[[:space:]]+)?(boston|ma[[:space:]]+02128|02128)([^a-z0-9]|$)|^[[:space:]]*1[[:space:]]+harborside[[:space:]]+(dr[.]?|drive)[[:space:]]*$';

const asRegExp=pattern=>new RegExp(pattern.replaceAll('[[:space:]]','\\s'));
const nonAirportRx=asRegExp(NON_AIRPORT),airportRx=asRegExp(AIRPORT);
function pickupWaitMinutes(pickupAddress){
  const pickup=String(pickupAddress??'').toLowerCase();
  return !nonAirportRx.test(pickup)&&airportRx.test(pickup)?AIRPORT_WAIT_MINUTES:STANDARD_WAIT_MINUTES;
}
function canMarkNoShow({status,arrivedAt,pickupAddress,now=Date.now()}){
  if(status!=='accepted'||!arrivedAt)return false;
  const arrival=Date.parse(arrivedAt);
  return Number.isFinite(arrival)&&Number.isFinite(now)&&now-arrival>=pickupWaitMinutes(pickupAddress)*60000;
}
const addr="lower(COALESCE(pickup_address,''))";
const pickupWaitMinutesSql=`CASE WHEN ${addr} !~ '${NON_AIRPORT}' AND ${addr} ~ '${AIRPORT}' THEN ${AIRPORT_WAIT_MINUTES} ELSE ${STANDARD_WAIT_MINUTES} END`;
module.exports={WAIT_MS,pickupWaitMinutes,canMarkNoShow,pickupWaitMinutesSql};
