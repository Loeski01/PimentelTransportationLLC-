'use strict';

// A closed, minimal schema. Never project payment, contact, or freeform notes to a driver.
const SEAT_TYPES=new Map([
 ['Rear-facing','A contramarcha'],
 ['Forward-facing harness','Hacia delante con arnés'],
 ['Booster','Elevador'],
 ['Not sure','Por adecuar a las medidas']
]);
function cleanFlightNumber(value){
 if(value==null||value==='')return null;
 if(typeof value!=='string'||value.length>14)throw new RangeError('Invalid flight number');
 const clean=value.trim().toUpperCase().replace(/ +/g,'');
 if(!clean)return null;
 if(!/^(?:[A-Z][A-Z0-9]{1,2}|[0-9][A-Z][A-Z0-9]?)\d{1,4}[A-Z]?$/.test(clean))throw new RangeError('Invalid flight number');
 return clean;
}
function seatMeasurement(input,kind){
 if(typeof input!=='string'||input.length>24)return null;
 const value=input.trim();
 const count=/^\d{1,3}(?:[.,]\d{1,2})?$/u;
 if(count.test(value))return value;
 const age=/^\d{1,2}(?:[.,]\d{1,2})?\s*(?:mo(?:nths?)?|mos|mes(?:es)?|yr(?:s)?|years?|y|años?|sem(?:anas?)?|weeks?|días?|days?)(?:\s*\d{1,2}\s*(?:mo(?:nths?)?|mos|mes(?:es)?))?$/iu;
 const weight=/^\d{1,3}(?:[.,]\d{1,2})?\s*(?:kgs?|kilogramos?|kilograms?|lbs?\.?|pounds?|libras?)$/iu;
 return (kind==='age'?age:weight).test(value)?value.replace(/\s+/g,' '):null;
}
function operationalDetails(input){
 if(input==null)return null;
 if(typeof input!=='object'||Array.isArray(input))throw new RangeError('Invalid driver details');
 const {flightNumber,childSeats}=input;
 const flight=cleanFlightNumber(flightNumber);
 if(childSeats!==undefined&&(!Array.isArray(childSeats)||childSeats.length>5))
  throw new RangeError('Invalid child seats');
 const seats=(childSeats||[]).map(seat=>{
  if(!seat||!SEAT_TYPES.has(seat.type))throw new RangeError('Invalid child seat type');
  return {type:seat.type,age:seatMeasurement(seat.age,'age'),weight:seatMeasurement(seat.weight,'weight')};
 });
 return flight||seats.length?{flightNumber:flight,childSeats:seats}:null;
}
// Only parse the server-generated per-leg seat field, never a complete freeform note.
function canonicalSeatLines(note){
 if(typeof note!=='string'||!note||note.length>800)return [];
 const seats=[];
 for(const [index,line] of note.split('\n').entries()){
  const match=/^(\d)\. ([^\n]+) \/ ([^\n]+) · Age\/Edad: ([^\n]{1,24}) · Weight\/Peso: ([^\n]{1,24})$/u.exec(line);
  if(!match||Number(match[1])!==index+1||index>=5||SEAT_TYPES.get(match[2])!==match[3])return [];
  seats.push({type:match[2],age:seatMeasurement(match[4],'age'),weight:seatMeasurement(match[5],'weight')});
 }
 return seats;
}
module.exports={operationalDetails,canonicalSeatLines};
