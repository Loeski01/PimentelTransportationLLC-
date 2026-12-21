'use strict';

// Public office/library addresses only. This QA service is not a customer geocoder.
const landmarks=new Map([
 ['149 dudley st|roxbury','02119'],
 ['1961 centre st|west roxbury','02132'],
 ['100 cambridge st|boston','02114,02129'],
 ['700 boylston st|boston','02116'],
 ['800 boylston st|boston','02199']
]);
const short={street:'st',avenue:'ave',road:'rd',drive:'dr',square:'sq',place:'pl'};
const normalize=x=>String(x??'').toLowerCase().replace(/\./g,'').replace(/\s+/g,' ').trim();
const street=x=>normalize(x).replace(/\b(street|avenue|road|drive|square|place)$/,v=>short[v]);
const publicAddressError=()=>Object.assign(new Error('No exact address or ZIP match. Check the street number, city and ZIP. / Verifica el número, la ciudad y el código postal.'),{status:422,code:'ADDRESS_NOT_FOUND'});
function needsZip(zips){
 return Object.assign(new Error('This street address matches more than one location. Enter the ZIP code'+
  (zips.length ? ' ('+zips.join(' or ')+')' : '')+'. / Esta dirección coincide con más de un lugar. Indica el ZIP.'),{status:422,code:'ADDRESS_NEEDS_ZIP'});
}
function publicLandmark(input){
 const raw=normalize(input);
 const number=raw.match(/^(\d{1,5})\s+/)?.[1];
 if(!number||/\b(?:apt|unit|suite|ste)\b|#/.test(raw))return null;
 const found=[];
 // Recognize each known public street before parsing the suffix. This avoids
 // assuming that the last word of a street is the start of a city.
 for(const [key,configured] of landmarks){
  const possibleZips=configured.split(',');
  const [line,area]=key.split('|');
  if(!line.startsWith(number+' '))continue;
  const tails=[line];
  for(const [long,abbr] of Object.entries(short))
   if(line.endsWith(' '+abbr))tails.push(line.slice(0,-abbr.length)+long);
  const prefix=tails.find(t=>raw===t||raw.startsWith(t+',')||raw.startsWith(t+' '));
  if(!prefix)continue;
  const suffix=raw.slice(prefix.length).trim().replace(/^,\s*/,'')
    .replace(/,\s*/g,' ').replace(/\s+/g,' ');
  const postal=suffix.match(/(?:^| )(\d{5})$/)?.[1];
  const place=suffix.replace(/(?:^| )\d{5}$/,'').replace(/(?:^| )ma$/,'').trim();
  const cityTyped=place===area||(area!=='boston'&&place===area+' boston');
  if((place&&!cityTyped)||(!cityTyped&&!postal))continue;
  found.push({street:line.slice(number.length+1),housenumber:number,area,
   city:'Boston',state:'Massachusetts',postcode:postal||(possibleZips.length===1?possibleZips[0]:null),possibleZips,
   cityTyped,zipTyped:Boolean(postal)});
 }
 const matching=found.filter(x=>!x.zipTyped||x.possibleZips.includes(x.postcode));
 return matching.length===1?matching[0]:found.length===1?found[0]:null;
}
function exactPoint(data,input){
 const candidates=(Array.isArray(data?.results)?data.results:[]).filter(row=>{
  const local=[row.city,row.municipality,row.suburb,row.district].map(normalize);
  return normalize(row.country_code)==='us' &&
    (normalize(row.state_code)==='ma'||normalize(row.state)==='massachusetts') &&
    typeof row.postcode==='string' && /^\d{5}$/.test(row.postcode) &&
    (!input.zipTyped||row.postcode===input.postcode) && String(row.housenumber)===input.housenumber && street(row.street)===input.street &&
    (local.includes('boston')||local.includes(input.area)) &&
    row.result_type==='building' && Number.isFinite(row.rank?.confidence) && row.rank.confidence>=.80 &&
    Number.isFinite(row.lat)&&Number.isFinite(row.lon)&&row.lat>=42.2&&row.lat<=42.45&&row.lon>=-71.25&&row.lon<=-70.9;
 });
 if(candidates.length===0)throw publicAddressError();
 const zips=[...new Set(candidates.map(p=>p.postcode))].sort();
 if(!input.zipTyped&&zips.length>1)throw needsZip(zips);
 if(candidates[0].postcode!==input.postcode)throw publicAddressError();
 // Near-identical rooftop variants are fine. Distant competing matches are not.
 const {lat,lon}=candidates[0];
 if(candidates.some(p=>Math.hypot(p.lat-lat,p.lon-lon)>.0006))throw publicAddressError();
 return {lat,lon,display_name:[input.housenumber+' '+input.street,input.city,'MA '+input.postcode].join(', ')};
}
module.exports={publicLandmark,exactPoint,publicAddressError,needsZip};
