const $=id=>document.getElementById(id);
async function send(message) {
  const reply=await chrome.runtime.sendMessage(message);
  if(!reply?.ok) throw Error(reply?.error || 'ارتباط با اکستنشن قطع شد.');
  return reply.data;
}
let busy=false;
async function execute(fn) {if(busy)return;busy=true;try{await fn();}catch(error){$('status').textContent=error.message;}finally{busy=false;}}
function show(data) {
  $('status').textContent=`${data.email}\n${data.active?'اشتراک فعال':'اشتراک غیرفعال'}${data.suspended?'؛ حساب تعلیق شده':''}\nاعتبار تا: ${data.expires?new Date(data.expires*1000).toLocaleString('fa-IR',{timeZone:'Asia/Tehran'}):'بدون اشتراک'}`;
  $('devices').replaceChildren();
  for(const item of data.devices) {
    const li=document.createElement('li'),button=document.createElement('button');li.textContent=item.device+(item.current?' (فعلی)':'');button.textContent='حذف دستگاه';
    button.onclick=()=>execute(async()=>{await send({type:'removeDevice',device:item.device});if(item.current){$('status').textContent='دستگاه حذف شد؛ دوباره وارد شو.';$('devices').replaceChildren();}else show(await send({type:'status'}));});
    li.append(button);$('devices').append(li);
  }
}
$('auth').onsubmit=event=>{
  event.preventDefault();
  execute(async()=>{
    const data=await send({type:event.submitter.value,email:$('email').value,password:$('password').value});$('password').value='';show(data);
  });
};
$('refresh').onclick=()=>execute(async()=>show(await send({type:'status'})));
$('logout').onclick=()=>execute(async()=>{try{await send({type:'logout'});}finally{$('devices').replaceChildren();$('status').textContent='خارج شدی.';}});
execute(async()=>{const settings=await send({type:'getSettings'});$('server').value=settings.server||'';$('email').value=settings.email||'';});
