"""Small subscription service. Run behind HTTPS; never receives brokerage data."""
from contextlib import contextmanager
import ipaddress
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DB = os.environ.get('SARKHATTI_DB', 'subscriptions.sqlite3')
ADMIN_KEY = os.environ.get('SARKHATTI_ADMIN_KEY', '')
ORIGINS = set(filter(None, os.environ.get('SARKHATTI_ORIGINS', '').split(',')))
SESSION_SECONDS = 7 * 86400


@contextmanager
def connect():
    db = sqlite3.connect(DB, timeout=10)
    db.row_factory = sqlite3.Row
    try:
        with db:
            yield db
    finally:
        db.close()


def initialize():
    with connect() as db:
        db.executescript('''
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
          expires REAL NOT NULL DEFAULT 0, suspended INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE IF NOT EXISTS sessions (
          token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, device TEXT NOT NULL,
          expires REAL NOT NULL, UNIQUE(user_id, device));
        CREATE TABLE IF NOT EXISTS leases (
          user_id INTEGER PRIMARY KEY, token TEXT NOT NULL, expires REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS grants (
          id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, days INTEGER NOT NULL,
          created REAL NOT NULL, expires REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS attempts (bucket TEXT PRIMARY KEY, start REAL, count INTEGER);
        ''')


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    value = hashlib.pbkdf2_hmac('sha256', password.encode(), bytes.fromhex(salt), 600_000).hex()
    return salt + ':' + value


class ApiError(Exception):
    def __init__(self, status, message):
        self.status, self.message = status, message


def require(condition, status, message):
    if not condition:
        raise ApiError(status, message)


def user_for(db, token):
    row = db.execute('''SELECT users.*, sessions.device FROM sessions JOIN users
      ON users.id=sessions.user_id WHERE sessions.token=? AND sessions.expires>?''',
      (digest(token), time.time())).fetchone()
    require(row is not None, 401, 'لطفاً دوباره وارد حساب شو.')
    return row


def account(db, user):
    return dict(email=user['email'], expires=user['expires'], suspended=bool(user['suspended']),
      active=not user['suspended'] and user['expires'] > time.time(),
      devices=[dict(device=r['device'], current=r['device'] == user['device']) for r in
        db.execute('SELECT device FROM sessions WHERE user_id=? AND expires>?', (user['id'], time.time()))])


def api(path, body, token, ip):
    now = time.time()
    with connect() as db:
        # Serializes device limits, subscription extensions and lease acquisition.
        db.execute('BEGIN IMMEDIATE')
        if path in ('/api/register', '/api/login', '/api/admin/grant', '/api/admin/suspend', '/api/admin/users'):
            bucket = ip + (':admin' if '/admin/' in path else ':auth')
            previous = db.execute('SELECT * FROM attempts WHERE bucket=?', (bucket,)).fetchone()
            start, count = (previous['start'], previous['count'] + 1) if previous and now - previous['start'] < 60 else (now, 1)
            db.execute('INSERT OR REPLACE INTO attempts VALUES (?,?,?)', (bucket, start, count))
            db.commit()  # Count failures too.
            require(count <= 20, 429, 'تلاش زیاد؛ یک دقیقه صبر کن.')
            db.execute('BEGIN IMMEDIATE')
        if path in ('/api/register', '/api/login'):
            email, password, device = body.get('email', ''), body.get('password', ''), body.get('device', '')
            require(isinstance(email, str) and 3 <= len(email) <= 254 and '@' in email, 400, 'ایمیل معتبر لازم است.')
            require(isinstance(password, str) and 12 <= len(password) <= 256, 400, 'رمز باید ۱۲ تا ۲۵۶ نویسه باشد.')
            require(isinstance(device, str) and 16 <= len(device) <= 80, 400, 'شناسهٔ دستگاه نامعتبر است.')
            email = email.strip().lower()
            user = db.execute('SELECT * FROM users WHERE email=?', (email,)).fetchone()
            if path == '/api/register':
                require(user is None, 409, 'این ایمیل قبلاً ثبت شده است.')
                db.execute('INSERT INTO users(email,password) VALUES (?,?)', (email, password_hash(password)))
                user = db.execute('SELECT * FROM users WHERE email=?', (email,)).fetchone()
            else:
                stored = user['password'] if user else password_hash('dummy-password-value', '00' * 16)
                require(hmac.compare_digest(stored, password_hash(password, stored.split(':')[0])), 401, 'ایمیل یا رمز نادرست است.')
            require(not user['suspended'], 403, 'حساب تعلیق شده است.')
            db.execute('DELETE FROM sessions WHERE expires<=?', (now,))
            devices = db.execute('SELECT device FROM sessions WHERE user_id=?', (user['id'],)).fetchall()
            require(device in [r['device'] for r in devices] or len(devices) < 2, 403, 'دو دستگاه فعال داری؛ ابتدا یکی را حذف کن.')
            session = secrets.token_urlsafe(32)
            db.execute('INSERT OR REPLACE INTO sessions VALUES (?,?,?,?)', (digest(session), user['id'], device, now + SESSION_SECONDS))
            return dict(token=session)
        if path.startswith('/api/admin/'):
            require(bool(ADMIN_KEY) and hmac.compare_digest(token, ADMIN_KEY), 401, 'دسترسی مدیریت معتبر نیست.')
            if path == '/api/admin/users':
                return dict(users=[dict(r) for r in db.execute('SELECT id,email,expires,suspended FROM users ORDER BY id DESC LIMIT 200')])
            email = body.get('email')
            require(isinstance(email, str), 400, 'ایمیل لازم است.')
            user = db.execute('SELECT * FROM users WHERE email=?', (email.strip().lower(),)).fetchone()
            require(user is not None, 404, 'کاربر پیدا نشد.')
            if path == '/api/admin/grant':
                days = body.get('days')
                require(type(days) is int and days in (30, 90), 400, 'فقط دورهٔ ۳۰ یا ۹۰ روزه مجاز است.')
                expires = max(now, user['expires']) + days * 86400
                db.execute('UPDATE users SET expires=? WHERE id=?', (expires, user['id']))
                db.execute('INSERT INTO grants(user_id,days,created,expires) VALUES (?,?,?,?)', (user['id'], days, now, expires))
                return dict(expires=expires)
            if path == '/api/admin/suspend':
                require(type(body.get('suspended')) is bool, 400, 'وضعیت تعلیق نامعتبر است.')
                db.execute('UPDATE users SET suspended=? WHERE id=?', (body['suspended'], user['id']))
                db.execute('DELETE FROM leases WHERE user_id=?', (user['id'],))
                return dict(ok=True)
            raise ApiError(404, 'مسیر پیدا نشد.')
        user = user_for(db, token)
        if path == '/api/status':
            return account(db, user)
        if path == '/api/logout':
            db.execute('DELETE FROM sessions WHERE token=?', (digest(token),))
            return dict(ok=True)
        if path == '/api/devices/remove':
            device = body.get('device')
            require(isinstance(device, str), 400, 'شناسهٔ دستگاه لازم است.')
            db.execute('DELETE FROM sessions WHERE user_id=? AND device=?', (user['id'], device))
            return dict(ok=True)
        if path == '/api/authorize':
            require(not user['suspended'] and user['expires'] > now, 403, 'اشتراک فعال نیست؛ برای تمدید با پشتیبانی تماس بگیر.')
            until = body.get('until')
            require(type(until) in (int, float) and now < until, 400, 'زمان اجرای نامعتبر است.')
            require(until <= user['expires'], 403, 'اشتراک تا پایان این اجرا اعتبار ندارد.')
            lease = db.execute('SELECT * FROM leases WHERE user_id=?', (user['id'],)).fetchone()
            require(not lease or lease['expires'] <= now, 409, 'یک اجرای دیگر فعال است؛ آن را متوقف کن یا تا پایان آن صبر کن.')
            lease_token = secrets.token_urlsafe(24)
            db.execute('INSERT OR REPLACE INTO leases VALUES (?,?,?)', (user['id'], digest(lease_token), until))
            return dict(lease=lease_token, expires=until)
        if path == '/api/release':
            lease = body.get('lease')
            require(isinstance(lease, str), 400, 'شناسهٔ اجرا نامعتبر است.')
            db.execute('DELETE FROM leases WHERE user_id=? AND token=?', (user['id'], digest(lease)))
            return dict(ok=True)
        raise ApiError(404, 'مسیر پیدا نشد.')


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def log_message(self, *_):
        pass  # No credentials or request bodies in logs.

    def reply(self, status, body, origin=None):
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        if origin in ORIGINS:
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        origin = self.headers.get('Origin')
        if origin not in ORIGINS:
            return self.reply(403, dict(error='Origin denied'))
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', origin)
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
        self.end_headers()

    def do_GET(self):
        files = {'/': 'portal.html', '/admin': 'admin.html', '/portal.js': 'portal.js', '/style.css': 'style.css', '/fonts/Vazirmatn-Regular.woff2': '../extension/fonts/Vazirmatn-Regular.woff2'}
        name = files.get(self.path)
        if not name:
            return self.reply(404, dict(error='Not found'))
        data = (Path(__file__).parent / name).read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', {'html':'text/html; charset=utf-8', 'js':'text/javascript; charset=utf-8', 'css':'text/css', 'woff2':'font/woff2'}[name.split('.')[-1]])
        self.send_header('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'")
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        origin = self.headers.get('Origin')
        host_origin = ('https' if self.headers.get('X-Forwarded-Proto') == 'https' else 'http') + '://' + self.headers.get('Host', '')
        try:
            require(not origin or origin in ORIGINS or origin == host_origin, 403, 'Origin denied')
            require(self.headers.get_content_type() == 'application/json', 415, 'JSON required')
            size = int(self.headers.get('Content-Length', '0'))
            require(0 < size <= 8192, 413, 'Request too large')
            body = json.loads(self.rfile.read(size))
            require(isinstance(body, dict), 400, 'JSON object required')
            token = self.headers.get('Authorization', '').removeprefix('Bearer ')
            ip = self.client_address[0]
            if os.environ.get('SARKHATTI_TRUST_PROXY') == '1' and ip in ('127.0.0.1', '::1'):
                ip = str(ipaddress.ip_address(self.headers.get('X-Real-IP', ip)))
            result = api(self.path, body, token, ip)
            self.reply(200, result, origin)
        except ApiError as error:
            self.reply(error.status, dict(error=error.message), origin)
        except (ValueError, TypeError):
            self.reply(400, dict(error='Invalid request'), origin)
        except Exception:
            self.reply(500, dict(error='خطای داخلی؛ دوباره تلاش کن.'), origin)


if __name__ == '__main__':
    if len(ADMIN_KEY) < 32 or ADMIN_KEY.startswith('REPLACE_'):
        raise SystemExit('Set SARKHATTI_ADMIN_KEY to a secret of at least 32 characters.')
    initialize()
    ThreadingHTTPServer((os.environ.get('SARKHATTI_HOST', '127.0.0.1'), int(os.environ.get('PORT', '8787'))), Handler).serve_forever()
