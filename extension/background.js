const optionsUrl = chrome.runtime.getURL('options.html');
async function restrictStorage() {
  await chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
  await chrome.storage.session.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
}
chrome.runtime.onInstalled.addListener(restrictStorage);
chrome.runtime.onStartup.addListener(restrictStorage);
function serverUrl(value) {
  const url = new URL(value);
  const local = ['127.0.0.1','localhost'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw Error('آدرس HTTPS ریشهٔ سرور لازم است؛ HTTP فقط برای localhost مجاز است.');
  return url.origin;
}
async function request(path, body = {}, config) {
  const settings = config || await chrome.storage.local.get(['server','token']);
  if(!settings.server) throw Error('ابتدا آدرس سرور و حساب را در تنظیمات وارد کن.');
  const response = await fetch(serverUrl(settings.server) + '/api/' + path, {method:'POST',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'Content-Type':'application/json',Authorization:'Bearer ' + (settings.token || '')},body:JSON.stringify(body)});
  let data;
  try {data=await response.json();} catch {throw Error('پاسخ سرور معتبر نیست.');}
  if(!response.ok) throw Error(data.error || 'خطای سرور اشتراک');
  return data;
}
async function release(tabId) {
  const key='lease:' + tabId;
  const saved=(await chrome.storage.session.get(key))[key];
  if(!saved) return;
  // Remove before awaiting the server, so a new lease cannot be erased by this release.
  await chrome.storage.session.remove(key);
  await request('release',{lease:saved.lease},saved);
}
chrome.tabs.onRemoved.addListener(tabId => {release(tabId).catch(()=>{});});
async function handle(message, sender) {
  const settingsPage = sender.url === optionsUrl && sender.id === chrome.runtime.id;
  const tradingPage = sender.id === chrome.runtime.id && sender.frameId === 0 && sender.tab && sender.url?.startsWith('https://d.easytrader.ir/');
  if(!message || typeof message !== 'object') throw Error('پیام نامعتبر');
  if(settingsPage) {
    if(message.type==='getSettings') {
      const saved=await chrome.storage.local.get(['server','device','email']);
      if(!saved.device) {saved.device=crypto.randomUUID();await chrome.storage.local.set({device:saved.device});}
      return saved;
    }
    if(message.type==='login' || message.type==='register') {
      const server=serverUrl(message.server);
      if(!(await chrome.permissions.contains({origins:[new URL(server).protocol + '//' + new URL(server).hostname + '/*']}))) throw Error('دسترسی به این سرور را از صفحهٔ تنظیمات تأیید کن.');
      let {device}=await chrome.storage.local.get('device');
      if(!device) {device=crypto.randomUUID();await chrome.storage.local.set({device});}
      const data=await request(message.type,{email:message.email,password:message.password,device},{server});
      await chrome.storage.local.set({server,token:data.token,email:message.email});
      return request('status');
    }
    if(message.type==='status') return request('status');
    if(message.type==='removeDevice') return request('devices/remove',{device:message.device});
    if(message.type==='logout') {
      try {await request('logout');} finally {await chrome.storage.local.remove(['token','email']);}
      return {ok:true};
    }
  }
  if(tradingPage) {
    if(message.type==='openSettings') {await chrome.runtime.openOptionsPage();return {ok:true};}
    if(message.type==='authorize') {
      const config=await chrome.storage.local.get(['server','token']);
      const data=await request('authorize',{until:message.until},config);
      await chrome.storage.session.set({['lease:' + sender.tab.id]:{...config,...data}});
      return {ok:true};
    }
    if(message.type==='release') {await release(sender.tab.id);return {ok:true};}
  }
  throw Error('دسترسی به این عملیات مجاز نیست.');
}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
  handle(message,sender).then(data=>respond({ok:true,data}),error=>respond({ok:false,error:error.message}));
  return true;
});
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
