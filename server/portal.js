const $ = id => document.getElementById(id);
const admin = document.body.dataset.admin === 'true';
let token = admin ? '' : sessionStorage.getItem('session') || '';
let device = localStorage.getItem('device');
if (!device) { device = crypto.randomUUID(); localStorage.setItem('device', device); }
const date = value => value ? new Date(value * 1000).toLocaleString('fa-IR', {timeZone:'Asia/Tehran'}) : 'بدون اشتراک';
async function request(path, body = {}) {
  const response = await fetch('/api/' + path, {method:'POST', headers:{'Content-Type':'application/json', Authorization:'Bearer ' + (admin ? $('adminKey').value : token)}, body:JSON.stringify(body)});
  const data = await response.json();
  if (!response.ok) throw Error(data.error || 'خطای سرور');
  return data;
}
async function show() {
  const data = await request('status');
  $('status').textContent = `${data.email}\n${data.active ? 'اشتراک فعال' : 'اشتراک غیرفعال'}${data.suspended ? '؛ حساب تعلیق شده' : ''}\nاعتبار تا: ${date(data.expires)}`;
  $('devices').replaceChildren();
  for (const item of data.devices) {
    const li = document.createElement('li'), button = document.createElement('button');
    li.textContent = item.device + (item.current ? ' (دستگاه فعلی)' : '');
    button.textContent = 'حذف دستگاه';
    button.onclick = () => execute(async () => { await request('devices/remove', {device:item.device}); if(item.current) logoutLocal(); else await show(); });
    li.append(button); $('devices').append(li);
  }
}
function logoutLocal() {token=''; sessionStorage.removeItem('session'); $('devices').replaceChildren(); $('status').textContent='خارج شدی.';}
let busy = false;
async function execute(fn) {
  if(busy) return;
  busy=true;
  try { await fn(); } catch(error) {$('status').textContent=error.message;} finally {busy=false;}
}
if (admin) {
  $('users').onclick = () => execute(async () => {
    const data = await request('admin/users');
    $('devices').replaceChildren();
    for (const user of data.users) {const li=document.createElement('li');li.textContent=`${user.email} | ${date(user.expires)}${user.suspended ? ' | تعلیق' : ''}`;$('devices').append(li);}
    $('status').textContent=`${data.users.length} کاربر (حداکثر ۲۰۰ کاربر اخیر)`;
  });
  $('grant').onclick = () => execute(async () => {
    const data = await request('admin/grant', {email:$('email').value, days:Number($('days').value)});
    $('status').textContent='تمدید انجام شد. اعتبار تا: ' + date(data.expires);
  });
  for (const [id,suspended] of [['suspend',true],['resume',false]]) $(id).onclick=()=>execute(async()=>{
    await request('admin/suspend',{email:$('email').value,suspended});$('status').textContent=suspended?'حساب تعلیق شد.':'تعلیق برداشته شد.';
  });
} else {
  $('auth').onsubmit = event => {
    event.preventDefault();
    execute(async () => {
      const data = await request(event.submitter.value, {email:$('email').value,password:$('password').value,device});
      token=data.token;sessionStorage.setItem('session',token);$('password').value='';await show();
    });
  };
  $('refresh').onclick=()=>execute(show);
  $('logout').onclick=()=>execute(async()=>{try{await request('logout');}finally{logoutLocal();}});
  if(token) execute(show);
}
