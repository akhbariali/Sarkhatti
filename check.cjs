const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = readFileSync(`${__dirname}/content.js`, 'utf8');
function run({dry = true, change = false, late = 0, hidden = false, count = 1, interval = 100, stopAfter, changeAfter} = {}) {
  let now = Date.parse('2026-12-14T08:44:59+03:30'), next;
  const clicks = [];
  const fields = Object.fromEntries(['time','count','interval','dry','arm','stop','status'].map(id => [id, {}]));
  fields.time.value = '08:45:00.000'; fields.dry.checked = dry;
  fields.count.value = String(count); fields.interval.value = String(interval);
  const button = {getClientRects:()=>[{}], getAttribute:()=>null, click:()=>clicks.push(now)};
  const inputs = {quantity:{value:'100'}, price:{value:'2000'}};
  const document = {hidden:false,title:'نماد',documentElement:{append(){}},
    createElement:()=>({style:{},attachShadow:()=>({getElementById:id=>fields[id],set innerHTML(value){}})}),
    querySelectorAll:()=>[button],getElementById:id=>inputs[id],addEventListener(){}};
  class Clock extends Date {static now(){return now;}}
  vm.runInNewContext(source,{document,window:{addEventListener(){}},location:{href:'https://d.easytrader.ir/'},Date:Clock,Intl,setTimeout:(fn,delay)=>{next={fn,delay};return 1;},clearTimeout(){next=null;}});
  fields.arm.onclick();
  if(count < 1 || count > 10 || !Number.isInteger(count) || interval < 100 || !Number.isInteger(interval)) {
    assert.equal(clicks.length,0); assert.equal(next,null); return fields.status.textContent;
  }
  assert.equal(fields.arm.disabled,true);
  if(change) inputs.price.value='2100';
  document.hidden=hidden;
  now += 1000 + late;
  let first = true, iterations = 0;
  while(next) {
    assert.ok(++iterations < 2000, 'timer did not finish');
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
assert.match(run(), /کلیکی انجام نشد/);
assert.match(run({dry:false}), /1 کلیک انجام شد/);
assert.match(run({dry:false,change:true}), /تغییر کرد/);
assert.match(run({dry:false,late:101}), /لغو شد/);
assert.match(run({dry:false,hidden:true}), /لغو شد/);
assert.match(run({count:10}), /10\/10/);
assert.match(run({dry:false,count:10}), /10 کلیک انجام شد/);
assert.match(run({dry:false,count:10,stopAfter:3}), /متوقف شد/);
assert.match(run({dry:false,count:10,changeAfter:2}), /تغییر کرد/);
assert.match(run({count:0}), /تعداد کلیک/);
assert.match(run({interval:99}), /فاصله باید/);
console.log('Passed: dry runs, one/ten clicks, intervals, stop during repeats, changed form, late timer, hidden tab, validation.');
