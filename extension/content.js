(() => {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;bottom:16px;left:16px;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' });
  // Register at document scope: @font-face inside a shadow root is not reliably loaded.
  if (typeof FontFace === 'function') {
    const font = new FontFace('SarkhattiVazirmatn', `url("${chrome.runtime.getURL('fonts/Vazirmatn-Regular.woff2')}")`);
    font.load().then(loaded => document.fonts.add(loaded)).catch(() => {});
  }
  root.innerHTML = `
    <style>
      *{box-sizing:border-box}section{direction:rtl;width:min(336px,calc(100vw - 32px));max-height:80vh;overflow:auto;padding:20px;background:linear-gradient(145deg,#17263b,#101b2c);color:#e8eff8;border:1px solid #ffffff19;border-radius:22px;font:13px/1.9 SarkhattiVazirmatn,Tahoma,sans-serif;box-shadow:0 20px 60px #0006,0 1px 0 #ffffff0d inset;color-scheme:dark;scrollbar-width:thin;scrollbar-color:#3a506a transparent}
      header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}strong{font-size:14px;font-weight:600;max-width:180px}label{display:block;color:#b6c7da;margin:15px 0 0;font-size:12px}.fields{display:grid;grid-template-columns:1fr 1fr;gap:12px}
      input,button{font:inherit}input:not([type=checkbox]){display:block;width:100%;margin-top:7px;min-height:44px;padding:10px 12px;border:1px solid #ffffff17;border-radius:12px;background:#0a1422;color:#f0f6ff;direction:ltr;text-align:center;outline:none;transition:border-color .15s,box-shadow .15s}input[type=time]{font-size:19px;letter-spacing:1px}input:focus-visible{border-color:#5ce0cb;box-shadow:0 0 0 3px #5ce0cb18}input:disabled{opacity:.55}
      .mode{display:flex;align-items:center;gap:9px;padding:10px 12px;border:1px solid #ffffff12;background:#ffffff04;border-radius:12px;color:#d4e4f2;margin:16px 0}input[type=checkbox]{width:17px;height:17px;accent-color:#5ce0cb;margin:0;cursor:pointer}
      button{cursor:pointer;min-height:42px;padding:9px 14px;border:1px solid #ffffff19;border-radius:12px;color:#d7e5f4;background:#20334b;transition:background .15s,transform .15s}button:hover:enabled{background:#2b4562}button:active:enabled{transform:translateY(1px)}button:focus-visible{outline:2px solid #5ce0cb;outline-offset:3px}button:disabled{opacity:.35;cursor:not-allowed}#account{font-size:10px;min-height:30px;padding:5px 10px;border-radius:20px;white-space:nowrap;background:#ffffff06}.actions{display:grid;grid-template-columns:1fr 90px;gap:10px}#arm{background:#5ce0cb;color:#082620;border-color:transparent;font-weight:600}#arm:hover:enabled{background:#82ebdb}#stop{background:transparent;color:#f3b3b8}
      output{display:block;white-space:pre-wrap;overflow-wrap:anywhere;max-height:150px;overflow:auto;margin-top:16px;padding:12px;border:1px solid #ffffff0c;background:#07101c66;border-radius:12px;font-size:11px;scrollbar-width:thin}small{display:block;color:#8da4bd;font-size:10px;line-height:1.9}section>small:last-child{margin-top:12px}
    </style>
    <section><header><strong>کلیک زمان‌بندی‌شدهٔ ایزی‌تریدر</strong>
      <button id="account">حساب و اشتراک</button></header>
      <small>زمان تهران؛ وابسته به ساعت دستگاه. صفحه باز و دستگاه بیدار بماند.</small>
      <label>زمان: <input id="time" type="time" step="0.001" value="08:45:00.000"></label>
      <div class="fields"><label>تعداد کلیک: <input id="count" type="number" min="1" step="1" value="1"></label>
      <label>فاصله (میلی‌ثانیه): <input id="interval" type="number" min="1" step="1" value="300"></label></div>
      <label class="mode"><input id="dry" type="checkbox" checked> آزمایشی؛ بدون کلیک</label>
      <div class="actions"><button id="arm">فعال‌کردن</button><button id="stop" disabled>توقف</button></div>
      <output id="status" role="status">ابتدا فرم خرید را خودت آماده کن.</output>
      <small>هر کلیک ممکن است سفارش مستقل ایجاد کند. پذیرش درخواست، دقت و جایگاه صف تضمین نمی‌شود.</small>
    </section>`;
  document.documentElement.append(host);
  const $ = id => root.getElementById(id);
  let timer, armed = false, checking = false, licensed = false, generation = 0, log = [];
  async function license(message) {
    const reply = await chrome.runtime.sendMessage(message);
    if (!reply?.ok) throw Error(reply?.error || 'ارتباط با سرویس اشتراک برقرار نشد.');
  }
  function release() {
    if (licensed) { licensed = false; license({type:'release'}).catch(() => {}); }
  }
  $('account').onclick = () => license({type:'openSettings'}).catch(error => stop(error.message));
  function stop(message) {
    generation++;
    clearTimeout(timer);
    armed = false;
    release();
    for (const id of ['time', 'count', 'interval', 'dry', 'arm']) $(id).disabled = false;
    $('stop').disabled = true;
    $('status').textContent = [message, ...log].join('\n');
  }
  function snapshot() {
    const buttons = [...document.querySelectorAll('button[aria-label="ارسال خرید"]')]
      .filter(el => el.getClientRects().length);
    const quantity = document.getElementById('quantity');
    const price = document.getElementById('price');
    if (buttons.length !== 1 || !quantity || !price) throw Error('یک فرم خرید باز و قابل‌شناسایی لازم است.');
    const button = buttons[0];
    if (button.disabled || button.getAttribute('aria-disabled') === 'true' || button.getAttribute('aria-busy') === 'true') throw Error('دکمهٔ ارسال آماده نیست.');
    if (!quantity.value.trim() || !price.value.trim() || !/[1-9۱-۹]/.test(quantity.value) || !/[1-9۱-۹]/.test(price.value)) throw Error('قیمت و تعداد را وارد کن.');
    return { button, quantity, price, signature: JSON.stringify([location.href, document.title, quantity.value, price.value]) };
  }
  $('stop').onclick = () => stop('متوقف شد.');
  document.addEventListener('visibilitychange', () => {
    if (armed && document.hidden) stop('لغو شد: صفحه به پس‌زمینه رفت.');
  });
  window.addEventListener('pagehide', () => stop('لغو شد: خروج از صفحه.'));
  $('arm').onclick = async () => {
    if (armed || checking) return;
    log = [];
    try {
      if (document.hidden) throw Error('صفحه باید در پیش‌زمینه باشد.');
      const initial = snapshot();
      const value = $('time').value;
      if (!value) throw Error('زمان را مشخص کن.');
      const now = Date.now();
      const date = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Tehran',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
      const target = Date.parse(`${date}T${value}+03:30`);
      if (!Number.isFinite(target) || target <= now) throw Error('زمان باید در آیندهٔ همین روز تهران باشد.');
      const dry = $('dry').checked;
      const count = Number($('count').value), interval = Number($('interval').value);
      if (!Number.isSafeInteger(count) || count < 1) throw Error('تعداد کلیک باید عدد صحیح مثبت باشد.');
      if (!Number.isSafeInteger(interval) || interval < 1) throw Error('فاصله باید عدد صحیح مثبت بر حسب میلی‌ثانیه باشد.');
      const end = target + (count - 1) * interval + 10000;
      if (!Number.isSafeInteger(end) || end > 8640000000000000) throw Error('زمان پایان اجرا از محدودهٔ قابل محاسبه خارج است.');
      if (!dry) {
        const attempt = ++generation;
        checking = true;
        for (const id of ['time', 'count', 'interval', 'dry', 'arm']) $(id).disabled = true;
        $('stop').disabled = false;
        $('status').textContent = 'در حال بررسی اشتراک؛ هنوز اجرا فعال نشده است…';
        try {
          await license({type:'authorize', until:end / 1000});
          licensed = true;
        } finally { checking = false; }
        if (attempt !== generation) { release(); return; }
        if (document.hidden || Date.now() >= target) throw Error('پس از بررسی اشتراک، زمان گذشته یا صفحه پنهان شده؛ دوباره فعال کن.');
      }
      let completed = 0, nextTarget = target, previous;
      armed = true;
      for (const id of ['time', 'count', 'interval', 'dry', 'arm']) $(id).disabled = true;
      $('stop').disabled = false;
      $('status').textContent = `${dry ? 'آزمایشی' : 'کلیک واقعی'} در ${value} تهران\n${count} نوبت با فاصلهٔ حداقل ${interval} ms\nقیمت: ${initial.price.value} | تعداد هر سفارش: ${initial.quantity.value}`;
      const tick = () => {
        if (!armed) return;
        try {
          const current = snapshot();
          if (current.button !== initial.button || current.quantity !== initial.quantity || current.price !== initial.price || current.signature !== initial.signature) throw Error('فرم یا نماد تغییر کرد؛ دوباره فعال کن.');
          const remaining = nextTarget - Date.now();
          if (remaining > 0) { timer = setTimeout(tick, Math.min(remaining, 50)); return; }
          const actual = Date.now();
          if (document.hidden || actual - nextTarget > 100) throw Error('ارسال لغو شد: صفحه پنهان یا تأخیر بیشتر از ۱۰۰ میلی‌ثانیه.');
          if (!dry) current.button.click();
          completed++;
          log.push(`${completed}/${count}: ${new Date(actual).toISOString()} | تأخیر: ${actual - nextTarget} ms${previous === undefined ? '' : ` | فاصله: ${actual - previous} ms`}`);
          // ponytail: keep only 200 recent entries so large repeat counts do not grow memory without bound.
          if (log.length > 200) log.shift();
          if (completed === count) {
            stop(`${dry ? 'آزمایش تمام شد؛ کلیکی انجام نشد.' : `${completed} کلیک انجام شد؛ پذیرش سفارش‌ها را در ایزی‌تریدر بررسی کن.`}\nاین زمان‌ها مربوط به اجرای برنامه‌اند، نه پذیرش سفارش.`);
            return;
          }
          if (!armed) return;
          previous = actual;
          // Never catch up with a burst after a delayed callback or slow click handler.
          nextTarget = Date.now() + interval;
          $('status').textContent = `${dry ? 'آزمایشی' : 'کلیک واقعی'}؛ ${completed}/${count}\n${log.join('\n')}`;
          timer = setTimeout(tick, Math.min(interval, 50));
        } catch (error) { stop(error.message); }
      };
      tick();
    } catch (error) { stop(error.message); }
  };
})();
