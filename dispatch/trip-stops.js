'use strict';

const MAX_STOPS=5;
const MAX_STOP_LENGTH=200;

function tripStops(value){
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length>MAX_STOPS)throw RangeError('Invalid trip stops');
  return Array.from(value, stop=>{
    const address=typeof stop==='string'?stop.trim():'';
    if(!address||address.length>MAX_STOP_LENGTH||/[\u0000-\u001f\u007f]/u.test(address))throw RangeError('Invalid stop address');
    return address;
  });
}

module.exports={tripStops,MAX_STOPS,MAX_STOP_LENGTH};
