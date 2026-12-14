(() => {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;bottom:16px;left:16px;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      section{direction:rtl;background:#172333;color:#fff;padding:16px;border:1px solid #7691ac;border-radius:12px;width:280px;max-height:80vh;overflow:auto;font:13px/1.8 Tahoma,sans-serif;box-shadow:0 4px 24px #0005}
      label{display:block;margin:8px 0}input,button{font:inherit}input[type=time]{width:160px;direction:ltr}button{padding:5px 12px;cursor:pointer;margin:4px}output{display:block;white-space:pre-wrap;overflow-wrap:anywhere}small{display:block;color:#ced9e5}
    </style>
    <section><strong>کلیک زمان‌بندی‌شدهٔ ایزی‌تریدر</strong>
      <button id="account">حساب و اشتراک</button>
      <small>زمان تهران؛ وابسته به ساعت دستگاه. صفحه باز و دستگاه بیدار بماند.</small>
      <label>زمان: <input id="time" type="time" step="0.001" value="08:45:00.000"></label>
      <label>تعداد کلیک: <input id="count" type="number" min="1" max="10" step="1" value="1"></label>
      <label>فاصله (میلی‌ثانیه): <input id="interval" type="number" min="100" max="60000" step="1" value="300"></label>
      <label><input id="dry" type="checkbox" checked> آزمایشی؛ بدون کلیک</label>
      <button id="arm">فعال‌کردن</button><button id="stop" disabled>توقف</button>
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
      if (!Number.isInteger(count) || count < 1 || count > 10) throw Error('تعداد کلیک باید عدد صحیح از ۱ تا ۱۰ باشد.');
      if (!Number.isInteger(interval) || interval < 100 || interval > 60000) throw Error('فاصله باید عدد صحیح از ۱۰۰ تا ۶۰۰۰۰ میلی‌ثانیه باشد.');
      if (!dry) {
        const attempt = ++generation;
        checking = true;
        for (const id of ['time', 'count', 'interval', 'dry', 'arm']) $(id).disabled = true;
        $('stop').disabled = false;
        $('status').textContent = 'در حال بررسی اشتراک؛ هنوز اجرا فعال نشده است…';
        try {
          await license({type:'authorize', until:(target + (count - 1) * interval + 10000) / 1000});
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
