const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const express=require('express');

const app=express();app.use(express.json());
const requests=[],reference='PT-A-'+'1'.repeat(24),sessionId='cs_test_fixture123456789';
let returned=false,enabled=true;
app.get('/',(req,res)=>res.type('html').send(fs.readFileSync(root+'/index.html','utf8').replace('data-stripe-preflight="false"','data-stripe-preflight="true"')));
app.get('/api/approval-payment-availability',(_req,res)=>res.json({available:enabled}));
app.get('/api/stripe-booking-availability',(_req,res)=>res.json({available:true,bookingPaymentPreferences:true}));
app.post('/api/quote',(_req,res)=>res.json({amount:8000,miles:10,minutes:25}));
app.post('/api/approval-payment/setup',(req,res)=>{requests.push(req.body);res.json({reference,sessionId,url:'https://checkout.stripe.com/c/pay/fixture'});});
app.post('/api/approval-payment/setup-status',(req,res)=>{assert.equal(req.body.reference,reference);assert.equal(req.body.sessionId,sessionId);res.json({reference,state:returned?'card_registered':'pending_card_setup'});});
app.get('/fixture/state',(_req,res)=>res.json({requests}));
app.post('/fixture/return',(_req,res)=>{returned=true;res.json({ok:true})});
app.use(express.static(root));
app.use((_req,res)=>res.json({available:true}));
app.listen(Number(process.env.APPROVAL_UI_FIXTURE_PORT)||18842,'127.0.0.1',()=>console.log('Ready'));
