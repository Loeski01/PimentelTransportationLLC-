'use strict';

// Public office/library addresses only. This QA service is not a customer geocoder.
const landmarks=new Map([
 ['149 dudley st|roxbury','02119'],
 ['1961 centre st|west roxbury','02132'],
 ['100 cambridge st|boston','02114'],
 ['700 boylston st|boston','02116'],
 ['800 boylston st|boston','02199']
]);
const short={street:'st',avenue:'ave',road:'rd',drive:'dr',square:'sq',place:'pl'};
const normalize=x=>String(x??'').toLowerCase().replace(/\./g,'').replace(/\s+/g,' ').trim();
const street=x=>normalize(x).replace(/\b(street|avenue|road|drive|square|place)$/,v=>short[v]);
const publicAddressError=()=>Object.assign(new Error('No exact address or ZIP match. Check the street number, city and ZIP. / Verifica el número, la ciudad y el código postal.'),{status:422,code:'ADDRESS_NOT_FOUND'});
function publicLandmark(input){
 const m=String(input??'').trim().match(/^(\d{1,5}) +([a-z. ]{1,60}), *([a-z ]{1,24}), *MA(?: +(\d{5}))?$/i);
 if(!m)return null;
 const housenumber=m[1], area=normalize(m[3]), way=street(m[2]), postal=landmarks.get(housenumber+' '+way+'|'+area);
 if(!postal)return null;
 return {street:way,housenumber,area,city:'Boston',state:'Massachusetts',postcode:m[4]||postal,correctPostcode:postal};
}
function exactPoint(data,input){
 const candidates=(Array.isArray(data?.results)?data.results:[]).filter(row=>{
  const local=[row.city,row.municipality,row.suburb,row.district].map(normalize);
  return normalize(row.country_code)==='us' &&
    (normalize(row.state_code)==='ma'||normalize(row.state)==='massachusetts') &&
    row.postcode===input.postcode && String(row.housenumber)===input.housenumber && street(row.street)===input.street &&
    (local.includes('boston')||local.includes(input.area)) &&
    row.result_type==='building' && Number.isFinite(row.rank?.confidence) && row.rank.confidence>=.80 &&
    Number.isFinite(row.lat)&&Number.isFinite(row.lon)&&row.lat>=42.2&&row.lat<=42.45&&row.lon>=-71.25&&row.lon<=-70.9;
 });
 if(candidates.length===0)throw publicAddressError();
 // Near-identical rooftop variants are fine. Distant competing matches are not.
 const {lat,lon}=candidates[0];
 if(candidates.some(p=>Math.hypot(p.lat-lat,p.lon-lon)>.0006))throw publicAddressError();
 return {lat,lon,display_name:[input.housenumber+' '+input.street,input.city,'MA '+input.postcode].join(', ')};
}
module.exports={publicLandmark,exactPoint,publicAddressError};
