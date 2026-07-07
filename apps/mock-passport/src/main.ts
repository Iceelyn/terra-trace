import { verifyRecordHash } from '@terratrace/shared';
import Fastify from 'fastify';

/**
 * Mock downstream battery-passport platform (stand-in for Circulor / Sourcemap /
 * Minespider). It pulls the standardized provenance record from TerraTrace with
 * its API key and — crucially — re-verifies the record's integrity stamp
 * (recordHash) on its own, using nothing but the shared canonicalization rules.
 * That independent recomputation is the demo of the downstream handoff.
 */

const TERRATRACE_URL = process.env.TERRATRACE_URL ?? 'http://localhost:8080';
const API_KEY = process.env.TERRATRACE_API_KEY ?? 'tt_demo_2f8c1a4be9d7c305';
const PORT = Number(process.env.PORT ?? 4100);

interface StoredRecord {
  fetchedAt: string;
  lotCode: string;
  hashValid: boolean;
  integrityResult: string;
  record: Record<string, unknown>;
}

const received = new Map<string, StoredRecord>();

const app = Fastify({ logger: { level: 'warn' } });

app.get('/health', async () => ({ ok: true }));

/** Pull one lot's provenance record from TerraTrace. */
app.post<{ Body: { lotCode?: string; apiKey?: string } }>('/pull', async (req, reply) => {
  const lotCode = req.body?.lotCode?.trim();
  if (!lotCode) return reply.code(400).send({ error: 'lotCode required' });
  const apiKey = req.body?.apiKey ?? API_KEY;

  const res = await fetch(`${TERRATRACE_URL}/api/export/v1/lots/${encodeURIComponent(lotCode)}/provenance`, {
    headers: { 'X-API-Key': apiKey },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    return reply.code(res.status).send({
      error: `TerraTrace refused the request (${res.status})`,
      message: body.message ?? res.statusText,
    });
  }
  const record = (await res.json()) as Record<string, unknown>;

  // Independent recipient-side integrity check: recompute the record hash from
  // the canonicalized payload. No trust in the transport or in TerraTrace's UI.
  const hashCheck = verifyRecordHash(record);
  const integrity = record.integrity as { result?: string } | undefined;
  const stored: StoredRecord = {
    fetchedAt: new Date().toISOString(),
    lotCode,
    hashValid: hashCheck.ok,
    integrityResult: integrity?.result ?? 'UNKNOWN',
    record,
  };
  received.set(lotCode, stored);
  return stored;
});

app.get('/records', async () => [...received.values()].map(({ record: _r, ...meta }) => meta));
app.get<{ Params: { code: string } }>('/records/:code', async (req, reply) => {
  const rec = received.get(req.params.code);
  if (!rec) return reply.code(404).send({ error: 'not received yet' });
  return rec;
});

app.get('/', async (_req, reply) => reply.type('text/html').send(PAGE));

const PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>VoltPass — mock battery passport</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#101418;color:#e6e9ee;margin:0;padding:40px 20px}
.wrap{max-width:760px;margin:0 auto}
h1{font-size:22px} h1 span{color:#5eead4}
p.sub{color:#8b93a1}
.row{display:flex;gap:10px;margin:18px 0}
input{flex:1;padding:10px 12px;border-radius:8px;border:1px solid #2a3340;background:#1a2028;color:#e6e9ee;font:inherit}
button{padding:10px 18px;border-radius:8px;border:none;background:#14b8a6;color:#04211d;font-weight:700;cursor:pointer;font:inherit}
.card{background:#161c24;border:1px solid #232b36;border-radius:12px;padding:18px;margin:14px 0}
.ok{color:#4ade80;font-weight:700}.bad{color:#f87171;font-weight:700}
code{background:#0d1117;padding:2px 6px;border-radius:4px;font-size:12px;word-break:break-all}
pre{background:#0d1117;padding:14px;border-radius:8px;overflow:auto;font-size:12px;max-height:420px}
label{font-size:12px;color:#8b93a1;display:block;margin-bottom:4px}
</style></head><body><div class="wrap">
<h1>Volt<span>Pass</span> <small style="font-weight:400;color:#8b93a1">— mock downstream battery-passport platform</small></h1>
<p class="sub">Pulls the standardized provenance record from TerraTrace's export API with an API key,
then independently recomputes the record's integrity stamp (SHA-256 over canonical JSON).</p>
<div class="row"><div style="flex:1"><label>Lot code</label><input id="code" value="CU-2026-0001"></div>
<div style="flex:2"><label>API key (clear it to see the refusal)</label><input id="key" value="${API_KEY}"></div></div>
<div class="row"><button onclick="pull()">Pull provenance record</button></div>
<div id="out"></div>
<script>
async function pull(){
  const code=document.getElementById('code').value.trim();
  const key=document.getElementById('key').value;
  const out=document.getElementById('out');
  out.innerHTML='<div class="card">Fetching…</div>';
  const res=await fetch('/pull',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({lotCode:code,apiKey:key})});
  const data=await res.json();
  if(!res.ok){out.innerHTML='<div class="card"><span class="bad">✘ '+(data.error||'failed')+'</span><br><small>'+(data.message||'')+'</small></div>';return}
  const r=data.record;
  out.innerHTML='<div class="card">'
   +'<div>Record hash recomputed by VoltPass: <span class="'+(data.hashValid?'ok':'bad')+'">'+(data.hashValid?'✔ matches':'✘ MISMATCH')+'</span></div>'
   +'<div>Upstream chain integrity: <span class="'+(data.integrityResult==='VALID'?'ok':'bad')+'">'+data.integrityResult+'</span></div>'
   +'<div>Custody events: '+r.custodyChain.length+' · flags: '+r.flags.length+' · schema: <code>'+r.schema+'</code></div>'
   +'<div style="margin-top:8px">recordHash <code>'+r.recordHash+'</code></div>'
   +'</div><div class="card"><pre>'+JSON.stringify(r,null,2).replace(/</g,'&lt;')+'</pre></div>';
}
</script></div></body></html>`;

await app.listen({ port: PORT, host: '0.0.0.0' });
console.log(`VoltPass (mock passport platform) on http://localhost:${PORT} → TerraTrace at ${TERRATRACE_URL}`);
