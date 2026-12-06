import {getStore} from '@netlify/blobs';import{timingSafeEqual,randomBytes}from'node:crypto';import{validate}from'./validation.mjs';
const scanHeaders = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};
const json=(o,status=200)=>Response.json(o,{status,headers:scanHeaders});
const inlinePdf = row => new Response(Buffer.from(row.pdf, 'base64'), {
  headers: {
    ...scanHeaders,
    'Content-Type': 'application/pdf',
    'Content-Disposition': 'inline; filename="BYT-Hotel-Voucher.pdf"',
  },
});
const scanUnavailable = status => new Response(
  status === 404
    ? 'Hotel voucher not found. Ask Bin Yasin Travels for the correct QR or voucher link.'
    : 'Hotel voucher temporarily unavailable. Please try again shortly.',
  { status, headers: { ...scanHeaders, 'Content-Type': 'text/plain; charset=utf-8' } },
);
export default async function handler(req){
const url = new URL(req.url);
const path = url.pathname.replace(/^\/(?:\.netlify\/functions\/api|api)\/?/, '');
const isScan = path.startsWith('scan/') || path === 'scan' || url.pathname.startsWith('/v/');
try{const store=getStore({name:'byt-hotel-vouchers-v2',consistency:'strong'});
// A printed QR opens exactly one voucher; it never opens the admin portal.
if (isScan) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { ...scanHeaders, Allow: 'GET, HEAD' } });
  }
  const id = (url.pathname.startsWith('/v/') ? url.pathname.slice(3) : path.slice(5)).replace(/\/$/, '');
  if (!/^[a-f0-9]{64}$/.test(id)) return scanUnavailable(404);
  const row = await store.get('v/' + id, { type: 'json' });
  if (!row) return scanUnavailable(404);
  if (row.kind === 'pdf') {
    const pdf = inlinePdf(row);
    return req.method === 'HEAD' ? new Response(null, { headers: pdf.headers }) : pdf;
  }
  return new Response(null, { status: 302, headers: { ...scanHeaders, Location: '/voucher/' + id } });
}
// An unguessable 256-bit link grants read access to exactly one voucher.
if(req.method==='GET'&&path.startsWith('view/')){const id=path.slice(5);if(!/^[a-f0-9]{64}$/.test(id))return json({error:'Voucher not found'},404);const row=await store.get('v/'+id,{type:'json'});if(!row)return json({error:'Voucher not found'},404);if(url.searchParams.get('pdf')==='1'&&row.kind==='pdf')return inlinePdf(row);const{pdf,...safe}=row;return json(safe);}
const password=process.env.ADMIN_PASSWORD;if(!password||password.length<16)return json({error:'Set ADMIN_PASSWORD (at least 16 characters) in Netlify environment variables, then redeploy.'},503);const supplied=(req.headers.get('Authorization')||'').replace(/^Bearer /,'');const a=Buffer.from(supplied),b=Buffer.from(password);if(a.length!==b.length||!timingSafeEqual(a,b))return json({error:'Incorrect admin password'},401);
if(req.method==='GET'&&path==='list'){const rows=[];for await(const page of store.list({prefix:'v/',paginate:true})){const blobs=page.blobs;for(let i=0;i<blobs.length;i+=10){const batch=blobs.slice(i,i+10);const records=await Promise.all(batch.map(blob=>store.get(blob.key,{type:'json'})));for(const v of records){if(v){const{pdf,passengers,stays,notes,transport,flights,...summary}=v;rows.push(summary)}}}}return json(rows.sort((a,b)=>b.updated.localeCompare(a.updated)));}
if(req.method==='POST'&&path==='save'){const origin=req.headers.get('origin');if(origin&&origin!==url.origin)return json({error:'Forbidden origin'},403);if(Number(req.headers.get('content-length'))>4500000)return json({error:'Upload too large'},413);const raw=await req.text();if(raw.length>4500000)return json({error:'Upload too large'},413);const input=JSON.parse(raw);const record=validate(input);let id=input.id;if(id){if(!/^[a-f0-9]{64}$/.test(id))return json({error:'Invalid voucher ID'},400);if(!await store.get('v/'+id))return json({error:'Voucher not found'},404);}else{id=randomBytes(32).toString('hex')}const row={...record,id,updated:new Date().toISOString()};await store.setJSON('v/'+id,row);const{pdf,...safe}=row;return json(safe);}
return json({error:'Not found'},404);
}catch(e){if(isScan){console.error('Voucher scan failed');return scanUnavailable(503)}if(e instanceof SyntaxError)return json({error:'Invalid JSON'},400);if(/required|checkout|passenger|hotel|voucher|PDF/i.test(e.message||''))return json({error:e.message},400);console.error('Voucher operation failed');return json({error:'Storage request failed. Check Netlify function logs and retry.'},500)}}
