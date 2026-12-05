import{test}from'node:test';import assert from'node:assert/strict';import{readFile}from'node:fs/promises';
const records=new Map();globalThis.__testStore={get:async k=>records.get(k)||null,setJSON:async(k,v)=>records.set(k,v),list:async function*(){yield{blobs:[...records.keys()].map(key=>({key}))}}};
const file=new URL('../netlify/functions/api.mjs',import.meta.url);let source=await readFile(file,'utf8');source=source.replace("import {getStore} from '@netlify/blobs';","const getStore=()=>globalThis.__testStore;").replace("'./validation.mjs'",JSON.stringify(new URL('../netlify/functions/validation.mjs',import.meta.url).href));const{default:handler}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
process.env.ADMIN_PASSWORD='test-only-random-secret-123456';
const req=(path,body,auth=true)=>new Request('https://test.netlify.app/api/'+path,{method:body?'POST':'GET',headers:{...(auth?{Authorization:'Bearer '+process.env.ADMIN_PASSWORD}:{}),...(body?{'Content-Type':'application/json',Origin:'https://test.netlify.app'}:{})},body:body?JSON.stringify(body):undefined});
test('anonymous cannot list or write; save, public view, replace keeps ID',async()=>{assert.equal((await handler(req('list',null,false))).status,401);assert.equal((await handler(req('save',{},false))).status,401);const pdf=Buffer.from('%PDF-1.7').toString('base64');const v=await(await handler(req('save',{name:'Test',ref:'BYT-1',kind:'pdf',pdf,pax:2}))).json();assert.match(v.id,/^[a-f0-9]{64}$/);assert.equal((await handler(req('view/'+v.id,null,false))).status,200);const p=await handler(req('view/'+v.id+'?pdf=1',null,false));assert.equal(await p.text(),'%PDF-1.7');const updated=await(await handler(req('save',{...v,name:'Updated',pdf}))).json();assert.equal(updated.id,v.id);assert.equal((await(await handler(req('view/'+v.id,null,false))).json()).name,'Updated');assert.equal((await(await handler(req('list'))).json()).length,1);assert.equal((await handler(req('view/'+'a'.repeat(64),null,false))).status,404)});

test('same anonymous scan URL serves the latest PDF inline, not login HTML', async () => {
  const sample = { name: 'QR test', ref: 'BYT-SCAN', kind: 'pdf', pax: 1 };
  const first = '%PDF-1.7\nSample original';
  const replacement = '%PDF-1.7\nSample replacement';
  const save = async (payload) => {
    const response = await handler(req('save', payload));
    assert.equal(response.status, 200);
    return response.json();
  };
  const { id } = await save({ ...sample, pdf: Buffer.from(first).toString('base64') });
  const scanUrl = 'https://test.netlify.app/v/' + id;
  const original = await handler(new Request(scanUrl));
  assert.equal(original.status, 200);
  assert.equal(original.headers.get('content-type'), 'application/pdf');
  assert.match(original.headers.get('content-disposition'), /^inline;/);
  assert.match(original.headers.get('cache-control'), /no-store/);
  assert.match(original.headers.get('x-robots-tag'), /noindex/);
  assert.equal(await original.text(), first);

  const updated = await save({ ...sample, id, pdf: Buffer.from(replacement).toString('base64') });
  assert.equal(updated.id, id);
  assert.equal(await (await handler(new Request(scanUrl))).text(), replacement);
  // Accept the pathname presented by a Netlify internal rewrite too.
  assert.equal(await (await handler(new Request('https://test.netlify.app/.netlify/functions/api/scan/' + id))).text(), replacement);
  const head = await handler(new Request(scanUrl, { method: 'HEAD' }));
  assert.equal(head.headers.get('content-type'), 'application/pdf');
  assert.equal(await head.text(), '');
});

test('created voucher scan opens the printable page; bad or missing links do not open admin', async () => {
  const response = await handler(req('save', {
    name: 'Test Family', ref: 'BYT-CREATED', kind: 'created',
    passengers: [{ name: 'Sample Guest' }],
    stays: [{ city: 'Makkah', hotel: 'Sample Hotel', in: '2027-01-10', out: '2027-01-15' }],
  }));
  assert.equal(response.status, 200);
  const { id } = await response.json();
  const scan = await handler(req('scan/' + id + '/', null, false));
  assert.equal(scan.status, 302);
  assert.equal(scan.headers.get('location'), '/voucher/' + id);
  assert.equal((await (await handler(req('view/' + id, null, false))).json()).ref, 'BYT-CREATED');
  assert.equal((await handler(req('scan/' + id, {}, false))).status, 405);
  assert.equal((await handler(req('scan/invalid', null, false))).status, 404);
  assert.equal((await handler(req('scan/' + 'a'.repeat(64), null, false))).status, 404);
});
