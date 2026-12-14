// Additional passenger-screen locales; primary English/Spanish copy is kept with the games.
const locales=new Map([
  ["Boston Trivia", ["Quiz de Boston", "Quiz sur Boston", "Quiz su Boston", "波士顿知识问答"]],
  ["General Trivia", ["Conhecimentos gerais", "Culture générale", "Cultura generale", "常识问答"]],
  ["Memory Match", ["Jogo da memória", "Jeu de mémoire", "Gioco di memoria", "记忆配对"]],
  ["Find the Star", ["Encontre a estrela", "Trouve l’étoile", "Trova la stella", "寻找星星"]],
  ["Sliding Puzzle", ["Quebra-cabeça deslizante", "Taquin", "Puzzle scorrevole", "滑块拼图"]],
  ["Tic-tac-toe", ["Jogo da velha", "Morpion", "Tris", "井字棋"]],
  ["Riddles", ["Adivinhas", "Devinettes", "Indovinelli", "猜谜语"]],
  ["Which Boston park dates to 1634?", ["Qual parque de Boston data de 1634?", "Quel parc de Boston date de 1634 ?", "Quale parco di Boston risale al 1634?", "波士顿的哪座公园始于1634年？"]],
  ["The Esplanade", ["Esplanade", "Esplanade", "Esplanade", "查尔斯河滨公园"]],
  ["Who plays baseball at Fenway Park?", ["Qual time de beisebol joga no Fenway Park?", "Quelle équipe de baseball joue au Fenway Park ?", "Quale squadra di baseball gioca al Fenway Park?", "哪支棒球队在芬威球场打比赛？"]],
  ["Celtics", ["Celtics", "Celtics", "Celtics", "凯尔特人队"]],
  ["Red Sox", ["Red Sox", "Red Sox", "Red Sox", "红袜队"]],
  ["Bruins", ["Bruins", "Bruins", "Bruins", "棕熊队"]],
  ["What color marks most of the Freedom Trail?", ["Que cor marca a maior parte da Freedom Trail?", "Quelle couleur marque la majeure partie du Freedom Trail ?", "Quale colore indica gran parte del Freedom Trail?", "自由之路的大部分路段用哪种颜色标记？"]],
  ["Blue", ["Azul", "Bleu", "Blu", "蓝色"]],
  ["Yellow", ["Amarelo", "Jaune", "Giallo", "黄色"]],
  ["Red", ["Vermelho", "Rouge", "Rosso", "红色"]],
  ["Which city is across the Charles River from Boston?", ["Qual cidade fica do outro lado do rio Charles, em frente a Boston?", "Quelle ville fait face à Boston, de l’autre côté de la rivière Charles ?", "Quale città si trova di fronte a Boston, sull’altra sponda del fiume Charles?", "与波士顿隔查尔斯河相望的是哪座城市？"]],
  ["Cambridge", ["Cambridge", "Cambridge", "Cambridge", "剑桥"]],
  ["Providence", ["Providence", "Providence", "Providence", "普罗维登斯"]],
  ["Portland", ["Portland", "Portland", "Portland", "波特兰"]],
  ["Boston Common", ["Boston Common", "Boston Common", "Boston Common", "波士顿公园"]],
  ["Fenway Park", ["Fenway Park", "Fenway Park", "Fenway Park", "芬威球场"]],
  ["Which planet is called the Red Planet?", ["Qual planeta é chamado de Planeta Vermelho?", "Quelle planète est surnommée la planète rouge ?", "Quale pianeta è detto il pianeta rosso?", "哪颗行星被称为红色星球？"]],
  ["Venus", ["Vênus", "Vénus", "Venere", "金星"]],
  ["Mars", ["Marte", "Mars", "Marte", "火星"]],
  ["Mercury", ["Mercúrio", "Mercure", "Mercurio", "水星"]],
  ["How many sides does a hexagon have?", ["Quantos lados tem um hexágono?", "Combien de côtés a un hexagone ?", "Quanti lati ha un esagono?", "六边形有几条边？"]],
  ["Six", ["Seis", "Six", "Sei", "六"]],
  ["Eight", ["Oito", "Huit", "Otto", "八"]],
  ["Five", ["Cinco", "Cinq", "Cinque", "五"]],
  ["What is the largest ocean?", ["Qual é o maior oceano?", "Quel est le plus grand océan ?", "Qual è l’oceano più grande?", "哪个大洋面积最大？"]],
  ["Atlantic", ["Atlântico", "Atlantique", "Atlantico", "大西洋"]],
  ["Indian", ["Índico", "Indien", "Indiano", "印度洋"]],
  ["Pacific", ["Pacífico", "Pacifique", "Pacifico", "太平洋"]],
  ["Which animal is a mammal?", ["Qual destes animais é um mamífero?", "Lequel de ces animaux est un mammifère ?", "Quale di questi animali è un mammifero?", "哪种动物是哺乳动物？"]],
  ["Octopus", ["Polvo", "Pieuvre", "Polpo", "章鱼"]],
  ["Dolphin", ["Golfinho", "Dauphin", "Delfino", "海豚"]],
  ["Crocodile", ["Crocodilo", "Crocodile", "Coccodrillo", "鳄鱼"]],
  ["What has hands but cannot clap?", ["O que tem ponteiros, mas não bate palmas?", "Qu’est-ce qui a des aiguilles, mais ne sait pas coudre ?", "Che cosa ha le lancette, ma non può applaudire?", "什么东西有指针，却不会鼓掌？"]],
  ["A tree", ["Uma árvore", "Un arbre", "Un albero", "一棵树"]],
  ["A chair", ["Uma cadeira", "Une chaise", "Una sedia", "一把椅子"]],
  ["A clock", ["Um relógio", "Une horloge", "Un orologio", "时钟"]],
  ["What gets wetter as it dries?", ["O que fica mais molhado quanto mais seca os outros?", "Qu’est-ce qui se mouille en séchant autre chose ?", "Che cosa si bagna mentre asciuga?", "什么东西越擦干别的东西，自己就越湿？"]],
  ["A towel", ["Uma toalha", "Une serviette", "Un asciugamano", "毛巾"]],
  ["The sun", ["O sol", "Le soleil", "Il sole", "太阳"]],
  ["A boat", ["Um barco", "Un bateau", "Una barca", "一艘船"]],
  ["What has teeth but cannot bite?", ["O que tem dentes, mas não pode morder?", "Qu’est-ce qui a des dents, mais ne peut pas mordre ?", "Che cosa ha i denti ma non può mordere?", "什么东西有齿却不会咬人？"]],
  ["A book", ["Um livro", "Un livre", "Un libro", "一本书"]],
  ["A comb", ["Um pente", "Un peigne", "Un pettine", "梳子"]],
  ["A balloon", ["Um balão", "Un ballon", "Un palloncino", "气球"]],
  [" wins!", [" venceu!", " gagne !", " vince!", "获胜！"]],
  ["Answer: ", ["Resposta: ", "Réponse : ", "Risposta: ", "答案："]],
  ["Card ", ["Carta ", "Carte ", "Carta ", "卡片 "]],
  ["Correct!", ["Correto!", "Bonne réponse !", "Esatto!", "答对了！"]],
  ["Diamond ", ["Losango ", "Losange ", "Rombo ", "菱形 "]],
  ["Draw!", ["Empate!", "Match nul !", "Pareggio!", "平局！"]],
  ["Empty space", ["Espaço vazio", "Case vide", "Casella vuota", "空格"]],
  ["Gold star", ["Estrela dourada", "Étoile dorée", "Stella dorata", "金色星星"]],
  ["Match all six pairs.", ["Encontre os seis pares.", "Retrouve les six paires.", "Trova tutte e sei le coppie.", "找出全部六对卡片。"]],
  ["Moves: ", ["Movimentos: ", "Coups : ", "Mosse: ", "步数："]],
  ["New puzzle", ["Novo quebra-cabeça", "Nouveau taquin", "Nuovo puzzle", "新拼图"]],
  ["Next question", ["Próxima pergunta", "Question suivante", "Domanda successiva", "下一题"]],
  ["Pick a game", ["Escolha um jogo", "Choisis un jeu", "Scegli un gioco", "选择游戏"]],
  ["Play again", ["Jogar novamente", "Rejouer", "Gioca di nuovo", "再玩一次"]],
  ["Puzzle solved!", ["Quebra-cabeça resolvido!", "Taquin résolu !", "Puzzle risolto!", "拼图完成！"]],
  ["Score: ", ["Pontuação: ", "Score : ", "Punteggio: ", "得分："]],
  ["See score", ["Ver pontuação", "Voir le score", "Vedi il punteggio", "查看得分"]],
  ["Slide tiles to put 1–8 in order.", ["Deslize as peças para colocar os números de 1 a 8 em ordem.", "Fais glisser les cases pour ranger les nombres de 1 à 8.", "Fai scorrere le tessere per ordinare i numeri da 1 a 8.", "滑动方块，将数字 1 至 8 按顺序排列。"]],
  ["Square ", ["Casa ", "Case ", "Casella ", "格子 "]],
  ["Tap the gold star · ", ["Toque na estrela dourada · ", "Touche l’étoile dorée · ", "Tocca la stella dorata · ", "点击金色星星 · "]],
  ["Tile ", ["Peça ", "Tuile ", "Tessera ", "方块 "]],
  ["Try the gold star!", ["Toque na estrela dourada!", "Essaie l’étoile dorée !", "Prova a toccare la stella dorata!", "试试点击金色星星！"]],
  ["Turn: ", ["Vez de: ", "Tour de : ", "Tocca a: ", "轮到："]],
  ["Two players · X starts", ["Dois jogadores · X começa", "Deux joueurs · X commence", "Due giocatori · Inizia X", "双人游戏 · X 先手"]],
  ["You found all 8 stars!", ["Você encontrou as 8 estrelas!", "Tu as trouvé les 8 étoiles !", "Hai trovato tutte e 8 le stelle!", "你找到了全部 8 颗星星！"]],
  ["You matched every pair!", ["Você encontrou todos os pares!", "Tu as retrouvé toutes les paires !", "Hai trovato tutte le coppie!", "你找到了全部配对！"]],
  ["‹ All games", ["‹ Todos os jogos", "‹ Tous les jeux", "‹ Tutti i giochi", "‹ 所有游戏"]],
]);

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
 const i=['pt-BR','fr','it','zh-Hans'].indexOf(lang);
 const t=(en,es)=>lang==='es'?es:i<0?en:(locales.get(en)?.[i]??en);
 const root=document.createElement('section'); root.className='vip-games';container.append(root);
 let timer,alive=true;
 const clear=()=>{clearTimeout(timer);timer=undefined;};
 const el=(tag,value,parent=root)=>{const e=document.createElement(tag);if(value)e.textContent=value;parent.append(e);return e;};
 const button=(label,action,parent=root,cls='',aria)=>{const b=el('button',label,parent);b.type='button';b.className=cls;if(aria)b.setAttribute('aria-label',aria);b.addEventListener('click',action);return b;};
 const status=(msg='')=>{const e=el('p',msg);e.className='vip-game-status';e.setAttribute('role','status');return e;};
 const board=(kind)=>{const e=el('div');e.className='vip-game-board '+kind;return e;};
 const open=(id)=>{if(!alive)return;clear();root.replaceChildren();root.dataset.game=String(id);el('h2',t(...titles[id]));button(t('‹ All games','‹ Todos los juegos'),menu,root,'vip-game-back');onActive(true);};
 function menu(){
  if(!alive)return;clear();root.replaceChildren();delete root.dataset.game;el('h2',t('Pick a game','Elige un juego'));onActive(false);
  const b=board('vip-game-menu');
  [()=>quiz(0,0),()=>quiz(1,1),memory,star,puzzle,tic,()=>quiz(6,2)].forEach((action,id)=>{if(!allowed || allowed.includes(['boston','general','memory','star','puzzle','tic','riddles'][id]))button(icons[id]+'  '+t(...titles[id]),action,b,'vip-game-card');});
 }
 function quiz(id,bankId){
  open(id);const q=shuffled(banks[bankId]);let index=0,score=0;
  const body=el('div');
  function step(){
   body.replaceChildren();
   if(index===q.length){onActive(false);el('h3',t('Score: ','Puntuación: ')+score+' / '+q.length,body);button(t('Play again','Volver a jugar'),()=>quiz(id,bankId),body);return;}
   const [prompt,values,answer]=q[index];el('p',(index+1)+' / '+q.length,body);el('h3',t(...prompt),body);
   const choices=el('div',null,body);choices.className='vip-game-board vip-answers';
   const feedback=el('p','',body);feedback.setAttribute('role','status');
   let answered=false;
   values.forEach((value,j)=>button(t(...value),()=>{
    if(answered)return; answered=true;const right=j===answer;if(right)score++;
    for(const [k,b] of [...choices.children].entries()){b.disabled=true;if(k===answer)b.dataset.result='correct';else if(k===j)b.dataset.result='wrong';}
    feedback.textContent=right?t('Correct!','¡Correcto!'):t('Answer: ','Respuesta: ')+t(...values[answer]);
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
