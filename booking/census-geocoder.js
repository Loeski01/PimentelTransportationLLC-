"use strict";

const endpoint = "https://geocoding.geo.census.gov/geocoder/locations/address";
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
  const parts = clean.split(",").map(s=>s.trim()).filter(Boolean);
  if (parts.length === 4 && /^\d{5}(?:-\d{4})?$/.test(parts[3])) parts[2] += " " + parts.pop();
  if (parts.length === 1) {
    // Accept a common comma-free address only if exactly one street/city split fits.
    // Use an explicit state abbreviation and do not accept unit data in this form.
    const singleLine = clean.match(/^(.+?)\s+(ma|nh|ri|ct|me|vt|ny|nj)(?:\s+\d{5}(?:-\d{4})?)?$/i);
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

async function locateWithCensus(address, signal, getJSON) {
  const fields = structuredAddress(address);
  if (!fields) return null;
  const params = new URLSearchParams({street:fields.street,city:fields.city,state:fields.state,benchmark:"Public_AR_Current",format:"json"});
  if (fields.zip) params.set("zip",fields.zip);
  const data = await getJSON(endpoint + "?" + params, signal, {redirect:"error"});
  if (!Array.isArray(data?.result?.addressMatches)) throw new Error("Invalid Census response");
  const expected = normalizeStreet(fields.street);
  const candidates = data.result.addressMatches.filter(match=>{
    const c = match.addressComponents;
    if (!c || c.state !== fields.state || normalize(c.city) !== normalize(fields.city) ||
        (fields.zip && c.zip !== fields.zip)) return false;
    const matchedStreet = match.matchedAddress?.split(",")[0];
    const lon = match.coordinates?.x, lat = match.coordinates?.y;
    return normalizeStreet(matchedStreet)===expected && Number.isFinite(lon) && Number.isFinite(lat) &&
      // Reject any anomalous point outside the broad Northeast coverage area.
      lon>=-80 && lon<=-66 && lat>=38 && lat<=48;
  });
  // If the service suggests multiple points, don't guess which one the customer meant.
  if (candidates.length!==1) return null;
  const match = candidates[0];
  return {lon:match.coordinates.x,lat:match.coordinates.y,display_name:match.matchedAddress};
}
module.exports = {locateWithCensus,structuredAddress};
