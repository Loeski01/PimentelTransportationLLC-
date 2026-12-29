"use strict";

const endpoint = "https://geocoding.geo.census.gov/geocoder/locations/address";
// Same strict street/city/ZIP checks used by the reservation quote geocoder.
const BOSTON_PLACES=new Set(["boston","west roxbury","east boston","south boston","jamaica plain","south end","roxbury","dorchester","mattapan","charlestown","hyde park","roslindale","brighton","allston","back bay","beacon hill","fenway","mission hill"]);
const states = new Map(Object.entries({ma:"massachusetts",nh:"new hampshire",ri:"rhode island",ct:"connecticut",me:"maine",vt:"vermont",ny:"new york",nj:"new jersey"}));
const streets = {
  street:"st", avenue:"ave", road:"rd", drive:"dr", boulevard:"blvd", lane:"ln", court:"ct",
  place:"pl", parkway:"pkwy", terrace:"ter", square:"sq", circle:"cir", highway:"hwy",
  north:"n", south:"s", east:"e", west:"w", northeast:"ne", northwest:"nw", southeast:"se", southwest:"sw"
};
const streetEnd = / (?:st|ave|rd|dr|blvd|ln|ct|pl|pkwy|ter|sq|cir|hwy|way|trail|trl|path|row|pike)(?: [nsew]{1,2})?$/;
const normalize = value => String(value || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"")
  .replace(/[^a-z0-9 ]+/g," ").trim().replace(/\s+/g," ");
const normalizeStreet = value => normalize(value).split(" ").map(token => Object.hasOwn(streets,token) ? streets[token] : token).join(" ");

function structuredAddress(address) {
  // Only use a complete street/city/state. Never pass comments, apartment numbers or passenger data.
  const clean = address.trim().replace(/,?\s+(?:united states(?: of america)?|usa|us)\s*$/i,"");
  // ZIP-only address means house number + street + ZIP, not a ZIP centroid.
  const zipOnly=clean.match(/^(.+?)(?:,\s*|\s+)(?:(ma|nh|ri|ct|me|vt|ny|nj)\s+)?(\d{5})(?:-\d{4})?$/i);
  if(zipOnly){
    const street=zipOnly[1].trim();
    if(/^\d+[a-z]? [\p{L}\d .'-]+$/iu.test(street)&&streetEnd.test(normalizeStreet(street))&&
      !/\b(?:apt|unit|suite|ste)\b|#/i.test(street))return {street,city:"",state:(zipOnly[2]||"").toUpperCase(),zip:zipOnly[3]};
  }
  const parts = clean.split(",").map(s=>s.trim()).filter(Boolean);
  if (parts.length === 4 && /^\d{5}(?:-\d{4})?$/.test(parts[3])) parts[2] += " " + parts.pop();
  if(parts.length===2&&BOSTON_PLACES.has(normalize(parts[1])))parts.push("MA");
  if(parts.length===1){
    // Boston's recognized localities can omit the state on the Boston site.
    const inferred=[...BOSTON_PLACES].sort((a,b)=>b.length-a.length).flatMap(city=>{
      const ending=new RegExp(" "+city+"$","i");
      if(!ending.test(clean))return [];
      const street=clean.replace(ending,"").trim();
      return streetEnd.test(normalizeStreet(street))?[[street,city]]:[];
    });
    if(inferred.length===1)parts.splice(0,1,...inferred[0],"MA");
  }
  if (parts.length === 1) {
    // Accept a common comma-free address only if exactly one street/city split fits.
    // Use an explicit state abbreviation and do not accept unit data in this form.
    const singleLine = clean.match(/^(.+?)\s+(massachusetts|new hampshire|rhode island|connecticut|maine|vermont|new york|new jersey|ma|nh|ri|ct|me|vt|ny|nj)(?:\s+\d{5}(?:-\d{4})?)?$/i);
    if (!singleLine || /\b(?:apt|suite|unit|ste|at)\b|#/i.test(singleLine[1])) return null;
    const tokens = singleLine[1].trim().split(/\s+/);
    const candidates = [];
    for (let i=3; i<tokens.length; i++) {
      const street = tokens.slice(0,i).join(" ");
      const city = tokens.slice(i).join(" ");
      if (streetEnd.test(normalizeStreet(street)) && /^[\p{L}][\p{L} .'-]{0,49}$/u.test(city)) {
        candidates.push([street,city]);
      }
    }
    if (candidates.length !== 1) return null;
    parts.splice(0,1,...candidates[0],clean.slice(singleLine[1].length).trim());
  }
  if (parts.length !== 3) return null;
  const [streetWithUnit,city,region] = parts;
  const street = streetWithUnit.replace(/\s+(?:(?:apt\.?|unit|suite|ste\.?)\s+#?|#)\s*[a-z0-9-]+$/i,"");
  const nonAddress = /\b(?:apt|suite|unit|ste)\b/i;
  if (!/^\d+[a-z]? [\p{L}\d .'-]+$/iu.test(street) || nonAddress.test(street) || !streetEnd.test(normalizeStreet(street)) ||
      !/^[\p{L}][\p{L} .'-]{0,49}$/u.test(city)) return null;
  const suffix = region.match(/^([a-z ]+?)(?:\s+(\d{5})(?:-\d{4})?)?$/i);
  if (!suffix) return null;
  const state = [...states].find(([code,name])=>[code,name].includes(normalize(suffix[1])))?.[0];
  if (!state) return null;
  return {street,city,state:state.toUpperCase(),zip:suffix[2]||""};
}

// Standardize only verified-shaped full street/city/state/ZIP inputs.
// Preserve house number, street name and city; incomplete or named POI queries
// continue through their established ambiguity/fallback logic.
function canonicalCompleteAddress(address) {
  const fields=structuredAddress(address);
  if(!fields?.city||!fields.state||!fields.zip)return address;
  // Keep the actual address text and shorten only its recognized street suffix.
  const suffixes={street:'St',st:'St',avenue:'Ave',ave:'Ave',road:'Rd',rd:'Rd',drive:'Dr',dr:'Dr',
    boulevard:'Blvd',blvd:'Blvd',lane:'Ln',ln:'Ln',court:'Ct',ct:'Ct',place:'Pl',pl:'Pl',
    parkway:'Pkwy',pkwy:'Pkwy',terrace:'Ter',ter:'Ter',square:'Sq',sq:'Sq',circle:'Cir',cir:'Cir',highway:'Hwy',hwy:'Hwy'};
  const street=fields.street.replace(/\s+/g,' ').replace(/\b(street|st|avenue|ave|road|rd|drive|dr|boulevard|blvd|lane|ln|court|ct|place|pl|parkway|pkwy|terrace|ter|square|sq|circle|cir|highway|hwy)\.?(?=(?: [nsew]{1,2})?$)/i,m=>suffixes[m.toLowerCase().replace(/\.$/,'')]||m);
  return street+', '+fields.city.replace(/\s+/g,' ')+', '+fields.state+' '+fields.zip;
}
async function locateWithCensus(address, signal, getJSON, {disambiguate=false}={}) {
  const fields = structuredAddress(address);
  if (!fields) return null;
  const params = new URLSearchParams({street:fields.street,benchmark:"Public_AR_Current",format:"json"});
  if(fields.city)params.set("city",fields.city);
  if(fields.state)params.set("state",fields.state);
  if (fields.zip) params.set("zip",fields.zip);
  const data = await getJSON(endpoint + "?" + params, signal, {redirect:"error"});
  if (!Array.isArray(data?.result?.addressMatches)) throw new Error("Invalid Census response");
  const expected = normalizeStreet(fields.street);
  const candidates = data.result.addressMatches.filter(match=>{
    const c = match.addressComponents;
    if (!c || !states.has(normalize(c.state)) || (fields.state&&c.state !== fields.state) ||
        (fields.city&&normalize(c.city) !== normalize(fields.city)) ||
        (fields.zip && c.zip !== fields.zip)) return false;
    const matchedStreet = match.matchedAddress?.split(",")[0];
    const lon = match.coordinates?.x, lat = match.coordinates?.y;
    return normalizeStreet(matchedStreet)===expected && Number.isFinite(lon) && Number.isFinite(lat) &&
      // Reject any anomalous point outside the broad Northeast coverage area.
      lon>=-80 && lon<=-66 && lat>=38 && lat<=48;
  });
  // If the service suggests multiple points, don't guess which one the customer meant.
  if(disambiguate&&candidates.length>1){
    const zips=[...new Set(candidates.map(x=>x.addressComponents.zip).filter(z=>typeof z==="string"&&/^\d{5}$/.test(z)))].sort();
    if(zips.length>=2&&zips.length<=5)throw Object.assign(
      new Error("More than one exact address matches. Include the ZIP code. / Hay más de una dirección. Indica el ZIP."),
      {status:422,code:"ADDRESS_NEEDS_ZIP",zipOptions:zips});
    throw Object.assign(new Error("More than one location matches. Confirm the complete street address and neighborhood."),
      {status:422,code:"ADDRESS_NEEDS_DETAIL"});
  }
  if (candidates.length!==1) return null;
  const match = candidates[0];
  return {lon:match.coordinates.x,lat:match.coordinates.y,display_name:match.matchedAddress};
}
module.exports = {locateWithCensus,structuredAddress,canonicalCompleteAddress};
