import assert from "node:assert/strict";
import test from "node:test";
import { buenosAiresDate } from "@salarivo/finance";
import { publicLeaseIndex } from "../src/finance-quote.ts";

test("la consulta pública de ICL usa una ventana compartida y conserva los decimales publicados", async()=>{
  let calls=0;
  const provider=publicLeaseIndex(async (input,options)=>{
    calls++;
    const url=new URL(String(input));
    assert.equal(url.origin,"https://api.bcra.gob.ar");
    assert.equal(url.pathname,"/estadisticas/v4.0/monetarias/40");
    assert.deepEqual([...url.searchParams.keys()].sort(),["desde","hasta","limit"]);
    assert.equal(options?.redirect,"error");
    assert.equal(options?.body,undefined);
    return new Response('{"results":[{"idVariable":40,"detalle":[{"fecha":"'+buenosAiresDate()+'","valor":1.230000001230}]}]}',
      {headers:{"content-type":"application/json"}});
  });
  const [a,b]=await Promise.all([provider(),provider()]);
  assert.equal(a.quotes[0]?.value,"1.230000001230");
  assert.equal(a.quotes[0]?.type,"icl");
  assert.equal(a.pending,false);
  assert.deepEqual(a,b);
  assert.deepEqual(await provider(),a);
  assert.equal(calls,1);
});

test("un ICL ausente, incompatible o corrupto queda pendiente",async()=>{
  const today=buenosAiresDate();
  for(const series of [
    {idVariable:39,detalle:[{fecha:today,valor:1}]},
    {idVariable:40,detalle:[]}, {idVariable:40,detalle:[{fecha:today,valor:-1}]},
    {idVariable:40,detalle:[{fecha:today,valor:1},{fecha:today,valor:2}]},
  ]) {
    const provider=publicLeaseIndex(async()=>Response.json({results:[series]}));
    assert.deepEqual(await provider(),{quotes:[],pending:true});
  }
});
