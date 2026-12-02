'use strict';

const vehicles = Object.freeze({
  'vehicle-1': 'Vehículo 1 · Suburban',
  'vehicle-2': 'Vehículo 2',
  'ipad-backup': 'iPad de respaldo'
});

function vehicleLabel(id) {
  return typeof id === 'string' && Object.hasOwn(vehicles, id) ? vehicles[id] : null;
}

module.exports = { vehicles, vehicleLabel };
