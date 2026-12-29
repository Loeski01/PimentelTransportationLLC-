// QA-only deployment entry. Never run this source on the commercial service.
if(process.env.RENDER_SERVICE_NAME!=='pimentel-dispatch-review')throw Error('GPS QA requires the separate review service');
const {makeApp}=require('./qa-gps-app');
makeApp().listen(Number(process.env.PORT)||10000,'0.0.0.0',()=>console.log('Isolated temporary GPS QA ready'));
