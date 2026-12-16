const copy=[
 ['Boston, Massachusetts','Boston y su puerto, vistos desde la orilla.','Boston and its harbor, seen from the shoreline.'],
 ['Boston, Massachusetts','El paseo junto al puerto y la silueta de la ciudad.','The harborfront promenade and city skyline.'],
 ['Boston, Massachusetts','La silueta de los edificios del centro junto al agua.','Downtown Boston’s towers along the waterfront.'],
 ['Río Charles · Boston','Puente atirantado entre el centro de Boston y Charlestown.','A cable-stayed bridge over the Charles River between downtown Boston and Charlestown.'],
 ['Fenway · Boston','Estadio y hogar de los Boston Red Sox.','The ballpark that is home to the Boston Red Sox.'],
 ['Beacon Hill · Boston','Capitolio estatal de Massachusetts, reconocible por su cúpula dorada.','The Massachusetts State House, known for its gold dome.'],
 ['Centro de Boston','Mercado histórico del conjunto Faneuil Hall.','A historic market hall at Faneuil Hall Marketplace.'],
 ['Boston, Massachusetts','El jardín público y sus botes cisne en la laguna.','Boston’s Public Garden and the Swan Boats on its lagoon.'],
 ['North End · Boston','La estatua de Paul Revere y Old North Church, en la Ruta de la Libertad.','The Paul Revere statue and Old North Church along the Freedom Trail.'],
 ['Centro de Boston','Parque histórico donde comienza la Ruta de la Libertad.','The historic public park where the Freedom Trail begins.'],
 ['Central Wharf · Boston','Acuario de Nueva Inglaterra, junto al puerto de Boston.','The New England Aquarium on Boston Harbor.'],
 ['Huntington Avenue · Boston','Museo de Bellas Artes, visto desde su entrada de Huntington Avenue.','The Museum of Fine Arts seen from Huntington Avenue.'],
 ['Cambridge, Massachusetts','Biblioteca Widener en el campus de Harvard.','Widener Library on the Harvard University campus.'],
 ['Cambridge, Massachusetts','La Gran Cúpula del MIT y los edificios Maclaurin.','MIT’s Great Dome and the Maclaurin Buildings.'],
 ['Commonwealth Avenue · Boston','Marsh Chapel en el campus de Boston University.','Marsh Chapel on the Boston University campus.'],
 ['Huntington Avenue · Boston','Krentzman Quadrangle, parte del campus de Northeastern.','Krentzman Quadrangle on the Northeastern University campus.'],
 ['Medford, Massachusetts','Ballou Hall, en el campus de Tufts University.','Ballou Hall on the Tufts University campus.']
];

const names = ["Boston, Massachusetts", "Boston Waterfront", "Boston Skyline", "Zakim Bridge", "Fenway Park", "Massachusetts State House", "Quincy Market", "Boston Public Garden", "Freedom Trail", "Boston Common", "New England Aquarium", "Museum of Fine Arts, Boston", "Harvard University", "MIT", "Boston University", "Northeastern University", "Tufts University"];
const namesEs = ["Boston, Massachusetts", "Paseo marítimo de Boston", "Horizonte de Boston", "Puente Zakim", "Fenway Park", "Capitolio de Massachusetts", "Quincy Market", "Jardín Público de Boston", "Ruta de la Libertad", "Boston Common", "Acuario de Nueva Inglaterra", "Museo de Bellas Artes de Boston", "Universidad de Harvard", "MIT", "Universidad de Boston", "Universidad Northeastern", "Universidad Tufts"];
const files = ["suburban1-vip-boston-01.jpg", "suburban1-vip-boston-02.jpg", "suburban1-vip-boston-03.webp", "suburban1-vip-boston-04.webp", "suburban1-vip-boston-05.webp", "suburban1-vip-boston-06.webp", "suburban1-vip-boston-07.webp", "suburban1-vip-boston-08.webp", "suburban1-vip-boston-09.webp", "suburban1-vip-boston-10.webp", "suburban1-vip-boston-11.webp", "suburban1-vip-boston-12.webp", "suburban1-vip-boston-13.webp", "suburban1-vip-boston-14.webp", "suburban1-vip-boston-15.webp", "suburban1-vip-boston-16.webp", "suburban1-vip-boston-17.webp"];
export const bostonSlides = files.map((file,i)=>({file,en:names[i],es:namesEs[i],place:copy[i][0],detailEs:copy[i][1],detail:copy[i][2]}));
export const bostonSets = [bostonSlides.slice(0,9),bostonSlides.slice(9)];
export function campaignBlocks(existing) {
  if(!existing.length) return bostonSets.map(set=>set.map(item=>item.file));
  const halfway=Math.ceil(existing.length/2);
  return bostonSets.map((set,i)=>{
    const original=i===0?existing.slice(0,halfway):existing.slice(halfway);
    return set.flatMap((item,n)=>n<original.length?[original[n],item.file]:[item.file]);
  });
}

// Harbor and historic center, then parks, museums and campuses.
const partnerOrder=[[1,0,10,6,8,3,5,9],[2,7,4,11,12,13,14,15,16]];
export const partnerBostonSets=partnerOrder.map(group=>group.map(i=>bostonSlides[i]));
export function partnerBostonBlocks(configured){
 const harbor=partnerBostonSets[0].map(item=>item.file),city=partnerBostonSets[1].map(item=>item.file);
 const already=new Set([...harbor,...city,'skyline.webp','suburban1-fenway-park.webp']);
 const extras=[...new Set(configured)].filter(file=>!already.has(file));
 return [harbor,[...city,...extras]];
}
