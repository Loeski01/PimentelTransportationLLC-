const banks=[
 [[['Which Boston park dates to 1634?','¿Qué parque de Boston data de 1634?'],[['Boston Common','Boston Common'],['Fenway Park','Fenway Park'],['The Esplanade','La Esplanada']],0],
 [['Who plays baseball at Fenway Park?','¿Quién juega béisbol en Fenway Park?'],[['Celtics','Celtics'],['Red Sox','Red Sox'],['Bruins','Bruins']],1],
 [['What color marks most of the Freedom Trail?','¿Qué color marca la mayor parte del Freedom Trail?'],[['Blue','Azul'],['Yellow','Amarillo'],['Red','Rojo']],2],
 [['Which city is across the Charles River from Boston?','¿Qué ciudad está al otro lado del río Charles desde Boston?'],[['Cambridge','Cambridge'],['Providence','Providence'],['Portland','Portland']],0]],
 [[['Which planet is called the Red Planet?','¿Qué planeta se llama el planeta rojo?'],[['Venus','Venus'],['Mars','Marte'],['Mercury','Mercurio']],1],
 [['How many sides does a hexagon have?','¿Cuántos lados tiene un hexágono?'],[['Six','Seis'],['Eight','Ocho'],['Five','Cinco']],0],
 [['What is the largest ocean?','¿Cuál es el océano más grande?'],[['Atlantic','Atlántico'],['Indian','Índico'],['Pacific','Pacífico']],2],
 [['Which animal is a mammal?','¿Cuál de estos animales es un mamífero?'],[['Octopus','Pulpo'],['Dolphin','Delfín'],['Crocodile','Cocodrilo']],1]],
 [[['What has hands but cannot clap?','¿Qué tiene manecillas pero no puede aplaudir?'],[['A tree','Un árbol'],['A chair','Una silla'],['A clock','Un reloj']],2],
 [['What gets wetter as it dries?','¿Qué se moja mientras seca?'],[['A towel','Una toalla'],['The sun','El sol'],['A boat','Un bote']],0],
 [['What has teeth but cannot bite?','¿Qué tiene dientes pero no puede morder?'],[['A book','Un libro'],['A comb','Un peine'],['A balloon','Un globo']],1]]
];
const titles=[['Boston Trivia','Trivia de Boston'],['General Trivia','Trivia general'],['Memory Match','Memoria'],['Find the Star','Encuentra la estrella'],['Sliding Puzzle','Rompecabezas'],['Tic-tac-toe','Tres en raya'],['Riddles','Adivinanzas']];
const icons=['🏙️','💡','🃏','⭐','🧩','⭕','🔎'];
const choose=a=>a[Math.floor(Math.random()*a.length)];
function shuffled(input){
 const a=[...input]; for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;
}
export function mountGames(container,{lang='en',allowed=null,onActive=()=>{}}={}){
 const i=lang==='es'?1:0,t=(en,es)=>i?es:en;
 const root=document.createElement('section'); root.className='vip-games';container.append(root);
 let timer,alive=true;
 const clear=()=>{clearTimeout(timer);timer=undefined;};
 const el=(tag,value,parent=root)=>{const e=document.createElement(tag);if(value)e.textContent=value;parent.append(e);return e;};
 const button=(label,action,parent=root,cls='',aria)=>{const b=el('button',label,parent);b.type='button';b.className=cls;if(aria)b.setAttribute('aria-label',aria);b.addEventListener('click',action);return b;};
 const status=(msg='')=>{const e=el('p',msg);e.className='vip-game-status';e.setAttribute('role','status');return e;};
 const board=(kind)=>{const e=el('div');e.className='vip-game-board '+kind;return e;};
 const open=(id)=>{if(!alive)return;clear();root.replaceChildren();root.dataset.game=String(id);el('h2',titles[id][i]);button(t('‹ All games','‹ Todos los juegos'),menu,root,'vip-game-back');onActive(true);};
 function menu(){
  if(!alive)return;clear();root.replaceChildren();delete root.dataset.game;el('h2',t('Pick a game','Elige un juego'));onActive(false);
  const b=board('vip-game-menu');
  [()=>quiz(0,0),()=>quiz(1,1),memory,star,puzzle,tic,()=>quiz(6,2)].forEach((action,id)=>{if(!allowed || allowed.includes(['boston','general','memory','star','puzzle','tic','riddles'][id]))button(icons[id]+'  '+titles[id][i],action,b,'vip-game-card');});
 }
 function quiz(id,bankId){
  open(id);const q=shuffled(banks[bankId]);let index=0,score=0;
  const body=el('div');
  function step(){
   body.replaceChildren();
   if(index===q.length){onActive(false);el('h3',t('Score: ','Puntuación: ')+score+' / '+q.length,body);button(t('Play again','Volver a jugar'),()=>quiz(id,bankId),body);return;}
   const [prompt,values,answer]=q[index];el('p',(index+1)+' / '+q.length,body);el('h3',prompt[i],body);
   const choices=el('div',null,body);choices.className='vip-game-board vip-answers';
   const feedback=el('p','',body);feedback.setAttribute('role','status');
   let answered=false;
   values.forEach((value,j)=>button(value[i],()=>{
    if(answered)return; answered=true;const right=j===answer;if(right)score++;
    for(const [k,b] of [...choices.children].entries()){b.disabled=true;if(k===answer)b.dataset.result='correct';else if(k===j)b.dataset.result='wrong';}
    feedback.textContent=right?t('Correct!','¡Correcto!'):t('Answer: ','Respuesta: ')+values[answer][i];
    button(index===q.length-1?t('See score','Ver puntuación'):t('Next question','Siguiente pregunta'),()=>{index++;step();},body).focus();
   },choices));
  }
  step();
 }
 function memory(){
  open(2);const symbols=shuffled(['🚙','✈️','🌉','🎵','🌟','🎈'].flatMap(x=>[x,x]));let first=-1,matched=0,busy=false;
  const s=status(t('Match all six pairs.','Encuentra los seis pares.'));const b=board('vip-memory');
  const label=j=>t('Card ','Carta ')+(j+1);
  const cards=symbols.map((v,j)=>button('?',()=>{
   if(busy||first===j||cards[j].disabled)return;
   cards[j].textContent=v;cards[j].setAttribute('aria-label',label(j)+' '+v);
   if(first<0){first=j;return;}const k=first;first=-1;
   if(symbols[k]===v){cards[k].disabled=cards[j].disabled=true;cards[k].dataset.result=cards[j].dataset.result='correct';matched++;if(matched===6)onActive(false);s.textContent=matched===6?t('You matched every pair!','¡Encontraste todos los pares!'):matched+' / 6';}
   else {busy=true;timer=setTimeout(()=>{for(const n of [j,k]){cards[n].textContent='?';cards[n].setAttribute('aria-label',label(n));}busy=false;},650);}
  },b,'',label(j)));
  button(t('Play again','Volver a jugar'),memory);
 }
 function star(){
  open(3);let round=0,previous=-1;const s=status(),b=board('vip-stars');
  function step(){
   b.replaceChildren();
   if(round===8){onActive(false);s.textContent=t('You found all 8 stars!','¡Encontraste las 8 estrellas!');button(t('Play again','Volver a jugar'),star,b);return;}
   const target=choose([...Array(12).keys()].filter(n=>n!==previous));previous=target;
   s.textContent=t('Tap the gold star · ','Toca la estrella dorada · ')+(round+1)+' / 8';
   for(let j=0;j<12;j++)button(j===target?'⭐':'◆',()=>{
    if(j===target){round++;step();}else s.textContent=t('Try the gold star!','¡Toca la estrella dorada!');
   },b,j===target?'vip-star':'',j===target?t('Gold star','Estrella dorada'):t('Diamond ','Rombo ')+(j+1));
  }
  step();
 }
 function puzzle(){
  open(4);const a=[1,2,3,4,5,6,7,8,0];let pos=8,prev=-1,moves=0,won=false;
  const neighbors=p=>[p>=3?p-3:-1,p<6?p+3:-1,p%3>0?p-1:-1,p%3<2?p+1:-1].filter(x=>x>=0);
  const swap=n=>{[a[pos],a[n]]=[a[n],a[pos]];prev=pos;pos=n;};
  const sorted=()=>a.every((v,j)=>v===(j+1)%9);
  for(let j=0;j<24;j++)swap(choose(neighbors(pos).filter(n=>n!==prev)));
  if(sorted())swap(neighbors(pos)[0]);
  const s=status(t('Slide tiles to put 1–8 in order.','Desliza las piezas para ordenar del 1 al 8.')),b=board('vip-grid3');
  function draw(focus){
   b.replaceChildren();a.forEach((v,j)=>{
    const tile=button(v?String(v):'—',()=>{if(won||!neighbors(pos).includes(j))return;const old=pos;swap(j);moves++;won=sorted();if(won)onActive(false);s.textContent=won?t('Puzzle solved!','¡Rompecabezas resuelto!'):t('Moves: ','Movimientos: ')+moves;draw(old);},b,'',v?t('Tile ','Pieza ')+v:t('Empty space','Espacio vacío'));
    tile.disabled=!v||won||!neighbors(pos).includes(j);if(j===focus&&!tile.disabled)tile.focus();
   });
  }
  draw();button(t('New puzzle','Nuevo rompecabezas'),puzzle);
 }
 function tic(){
  open(5);const a=Array(9).fill('');let player='X',over=false;
  const s=status(t('Two players · X starts','Dos jugadores · X empieza')),b=board('vip-grid3');
  const lines=[[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
  const cells=a.map((_,j)=>button('·',()=>{
   if(over||a[j])return;a[j]=player;cells[j].textContent=player;cells[j].disabled=true;
   cells[j].setAttribute('aria-label',t('Square ','Casilla ')+(j+1)+' '+player);
   const line=lines.find(row=>row.every(n=>a[n]===player));
   if(line||a.every(Boolean)){over=true;onActive(false);cells.forEach(c=>{c.disabled=true;});if(line)line.forEach(n=>{cells[n].dataset.result='correct';});s.textContent=line?player+t(' wins!',' gana!'):t('Draw!','¡Empate!');return;}
   player=player==='X'?'O':'X';s.textContent=t('Turn: ','Turno: ')+player;
  },b,'',t('Square ','Casilla ')+(j+1)));
  button(t('Play again','Volver a jugar'),tic);
 }
 menu();
 return ()=>{if(!alive)return;alive=false;clear();root.remove();onActive(false);};
}
