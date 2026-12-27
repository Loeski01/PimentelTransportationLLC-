import datetime, json, urllib.request, os
from playwright.sync_api import sync_playwright
base='http://127.0.0.1:'+os.environ.get('APPROVAL_UI_FIXTURE_PORT','18842')
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,headless=True,args=['--no-sandbox'])
 page=browser.new_page(viewport={'width':390,'height':844});errors=[];consent=[]
 def route(r):
  if r.request.url.startswith(base):r.continue_()
  elif r.request.url.startswith('https://checkout.stripe.com/'):r.fulfill(status=200,content_type='text/html',body='<h1>Fictitious Stripe Checkout</h1>')
  else:r.abort()
 page.route('**/*',route)
 page.on('pageerror',lambda e:errors.append(str(e)))
 def dialog(d):consent.append(d.message);d.accept()
 page.on('dialog',dialog)
 page.goto(base+'/#reserva');page.locator('#approvalPaymentExplanation').wait_for(state='visible')
 assert page.locator('#pago').input_value()=='now'
 assert page.locator('#pago option[value="later"]').is_disabled()
 assert page.locator('#pago option[value="coordinate"]').is_disabled()
 for id,v in [('origen','100 Fixture Street, Boston, MA 02101'),('destino','200 Fixture Street, Boston, MA 02101'),('nombre','Fixture Rider'),('email','fixture@example.invalid'),('telefono','6175550100'),('fecha',(datetime.date.today()+datetime.timedelta(days=4)).isoformat()),('hora','15:00')]:page.locator('#'+id).fill(v)
 page.locator('#pasajeros').select_option('2');page.locator('#tip').select_option('10')
 page.locator('#calcular').click();page.locator('#quoteResult').wait_for(state='visible')
 page.locator('#submitBooking').click();page.locator('#acceptCancellationPolicy').wait_for(state='visible');page.locator('#acceptCancellationPolicy').click()
 page.wait_for_url('https://checkout.stripe.com/**')
 requests=json.load(urllib.request.urlopen(base+'/fixture/state'))['requests'];assert len(requests)==1,requests
 assert requests[0]['approvalChargeAmountCents']==8800, requests[0]['approvalChargeAmountCents']
 assert requests[0]['approvalChargeConsentAccepted'] is True
 assert '$88.00' in consent[-1] and 'only if we approve' in consent[-1],consent
 urllib.request.urlopen(urllib.request.Request(base+'/fixture/return',data=b'{}',headers={'Content-Type':'application/json'}))
 page.goto(base+'/?approval_setup=success&session_id=cs_test_fixture123456789#reserva')
 page.locator('#paymentReturn').wait_for(state='visible')
 assert 'Card registered. Your request is pending approval; no charge has been made.' in page.locator('#paymentReturnStatus').inner_text(),page.locator('#paymentReturnStatus').inner_text()
 assert page.locator('#unifiedForm').is_hidden()
 assert page.evaluate("sessionStorage.getItem('pimentel-approval-setup-v1')") is None
 assert not errors,errors
 print('PASS: mobile quote -> cancellation consent -> exact $88 authorization -> fake setup checkout -> pending receipt; no legacy payment methods, no live network, zero JS errors.')
 browser.close()
