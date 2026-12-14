const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = readFileSync(`${__dirname}/../extension/content.js`, 'utf8');
async function run({dry = true, change = false, late = 0, hidden = false, count = 1, interval = 100, stopAfter, changeAfter, licenseOk = true, cancelDuringAuth = false} = {}) {
  let now = Date.parse('2026-12-14T08:44:59+03:30'), next;
  const clicks = [];
  const fields = Object.fromEntries(['time','count','interval','dry','arm','stop','status','account'].map(id => [id, {}]));
  fields.time.value = '08:45:00.000'; fields.dry.checked = dry;
  fields.count.value = String(count); fields.interval.value = String(interval);
  const button = {getClientRects:()=>[{}], getAttribute:()=>null, click:()=>clicks.push(now)};
  const inputs = {quantity:{value:'100'}, price:{value:'2000'}};
  const document = {hidden:false,title:'نماد',documentElement:{append(){}},
    createElement:()=>({style:{},attachShadow:()=>({getElementById:id=>fields[id],set innerHTML(value){}})}),
    querySelectorAll:()=>[button],getElementById:id=>inputs[id],addEventListener(){}};
  class Clock extends Date {static now(){return now;}}
  vm.runInNewContext(source,{document,window:{addEventListener(){}},location:{href:'https://d.easytrader.ir/'},Date:Clock,Intl,chrome:{runtime:{getURL:path=>'chrome-extension://test/'+path,sendMessage:async(message)=>{if(message.type==='authorize' && cancelDuringAuth) fields.stop.onclick();return {ok:licenseOk,error:'اشتراک فعال نیست'};}}},setTimeout:(fn,delay)=>{next={fn,delay};return 1;},clearTimeout(){next=null;}});
  await fields.arm.onclick();
  if(fields.status.textContent?.includes('محدودهٔ')) {assert.equal(clicks.length,0);assert.equal(next,null);return fields.status.textContent;}
  if(!dry && (!licenseOk || cancelDuringAuth)) {assert.equal(clicks.length,0);assert.equal(next,null);return fields.status.textContent;}
  if(count < 1 || !Number.isSafeInteger(count) || interval < 1 || !Number.isSafeInteger(interval)) {
    assert.equal(clicks.length,0); assert.equal(next,null); return fields.status.textContent;
  }
  assert.equal(fields.arm.disabled,true);
  if(change) inputs.price.value='2100';
  document.hidden=hidden;
  now += 1000 + late;
  let first = true, iterations = 0;
  while(next) {
    assert.ok(++iterations < 10000, 'timer did not finish');
    const task = next; next=null;
    if(!first) now += task.delay;
    first=false;
    task.fn();
    if(clicks.length === stopAfter) fields.stop.onclick();
    if(clicks.length === changeAfter) inputs.price.value='2100';
  }
  const expected = dry || change || hidden || late > 100 ? 0 : (stopAfter || changeAfter || count);
  assert.equal(clicks.length,expected);
  for(let i=1;i<clicks.length;i++) assert.ok(clicks[i]-clicks[i-1]>=interval);
  assert.equal(fields.arm.disabled,false);
  assert.equal(fields.stop.disabled,true);
  return fields.status.textContent;
}
(async () => {
assert.match(await run(), /کلیکی انجام نشد/);
assert.match(await run({dry:false}), /1 کلیک انجام شد/);
assert.match(await run({dry:false,change:true}), /تغییر کرد/);
assert.match(await run({dry:false,late:101}), /لغو شد/);
assert.match(await run({dry:false,hidden:true}), /لغو شد/);
assert.match(await run({count:10}), /10\/10/);
assert.match(await run({dry:false,count:10}), /10 کلیک انجام شد/);
assert.match(await run({dry:false,count:10,stopAfter:3}), /متوقف شد/);
assert.match(await run({dry:false,count:10,changeAfter:2}), /تغییر کرد/);
assert.match(await run({dry:false,licenseOk:false}), /اشتراک فعال نیست/);
assert.match(await run({dry:false,cancelDuringAuth:true}), /متوقف شد/);
assert.match(await run({count:0}), /تعداد کلیک/);
assert.match(await run({interval:0}), /فاصله باید/);
assert.match(await run({interval:-1}), /فاصله باید/);
assert.match(await run({interval:0.5}), /فاصله باید/);
assert.match(await run({count:-1}), /تعداد کلیک/);
assert.match(await run({count:1.5}), /تعداد کلیک/);
assert.match(await run({count:Infinity}), /تعداد کلیک/);
assert.match(await run({dry:false,count:25,interval:1}), /25 کلیک انجام شد/);
assert.match(await run({count:2,interval:65000}), /2\/2/);
const largeLog = await run({count:250,interval:1});
assert.match(largeLog, /51\/250:/);
assert.doesNotMatch(largeLog, /^1\/250:/m);
assert.match(await run({count:Number.MAX_SAFE_INTEGER,interval:Number.MAX_SAFE_INTEGER}), /محدودهٔ/);
console.log('Passed: dry runs, one/ten clicks, intervals, stop during repeats, changed form, late timer, hidden tab, validation.');

})().catch(error=>{console.error(error);process.exitCode=1;});
