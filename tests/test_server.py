import concurrent.futures
import importlib.util
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request

spec = importlib.util.spec_from_file_location('app', Path(__file__).parents[1] / 'server/app.py')
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


class SubscriptionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        app.DB = str(Path(self.temp.name) / 'test.db')
        app.ADMIN_KEY = 'test-only-admin-key-not-a-production-secret'
        app.initialize()
        self.password = 'a-long-test-password'
        self.device = 'test-device-00000001'
        self.token = self.call('/api/register', dict(email='user@example.test', password=self.password, device=self.device))['token']

    def tearDown(self):
        self.temp.cleanup()

    def call(self, path, body=None, token=None):
        return app.api(path, body or {}, token if token is not None else getattr(self, 'token', ''), 'test-client')

    def grant(self, days=30):
        return self.call('/api/admin/grant', dict(email='user@example.test', days=days), app.ADMIN_KEY)

    def test_expiry_renewal_and_admin_auth(self):
        self.assertFalse(self.call('/api/status')['active'])
        with self.assertRaises(app.ApiError):
            self.grant(31)
        with self.assertRaises(app.ApiError):
            self.call('/api/admin/grant', dict(email='user@example.test', days=30))
        first = self.grant()['expires']
        second = self.grant(90)['expires']
        self.assertEqual(second - first, 90 * 86400)
        self.assertTrue(self.call('/api/status')['active'])
        with app.connect() as db:
            self.assertNotIn(self.password, db.execute('SELECT password FROM users').fetchone()[0])
            self.assertNotEqual(self.token, db.execute('SELECT token FROM sessions').fetchone()[0])

    def test_device_limit_rotation_removal_and_logout(self):
        second = self.call('/api/login', dict(email='user@example.test', password=self.password, device='test-device-00000002'))['token']
        with self.assertRaises(app.ApiError):
            self.call('/api/login', dict(email='user@example.test', password=self.password, device='test-device-00000003'))
        self.call('/api/devices/remove', dict(device='test-device-00000002'))
        with self.assertRaises(app.ApiError):
            self.call('/api/status', token=second)
        self.call('/api/logout')
        with self.assertRaises(app.ApiError):
            self.call('/api/status')

    def test_lease_concurrency_and_release_ownership(self):
        self.grant()
        long_lease = self.call('/api/authorize', dict(until=time.time()+90000))
        self.call('/api/release', dict(lease=long_lease['lease']))
        body = dict(until=time.time() + 60)
        with concurrent.futures.ThreadPoolExecutor(2) as pool:
            futures = [pool.submit(self.call, '/api/authorize', body) for _ in range(2)]
            results, failures = [], 0
            for future in futures:
                try:
                    results.append(future.result())
                except app.ApiError:
                    failures += 1
        self.assertEqual((len(results), failures), (1, 1))
        self.call('/api/release', dict(lease='incorrect-lease'))
        with self.assertRaises(app.ApiError):
            self.call('/api/authorize', body)
        self.call('/api/release', dict(lease=results[0]['lease']))
        self.assertIn('lease', self.call('/api/authorize', body))

    def test_suspension_expiry_and_input_validation(self):
        with self.assertRaises(app.ApiError):
            self.call('/api/authorize', dict(until=time.time() + 60))
        self.grant()
        for until in (True, 'tomorrow', float('nan'), time.time()-1):
            with self.assertRaises(app.ApiError):
                self.call('/api/authorize', dict(until=until))
        self.call('/api/admin/suspend', dict(email='user@example.test', suspended=True), app.ADMIN_KEY)
        with self.assertRaises(app.ApiError):
            self.call('/api/authorize', dict(until=time.time()+60))
        self.assertFalse(self.call('/api/status')['active'])
        self.call('/api/admin/suspend', dict(email='user@example.test', suspended=False), app.ADMIN_KEY)
        with app.connect() as db:
            db.execute('UPDATE users SET expires=?', (time.time()+1,))
        with self.assertRaises(app.ApiError):
            self.call('/api/authorize', dict(until=time.time()+60))

    def test_rate_limit_counts_failed_logins(self):
        for _ in range(19):
            with self.assertRaises(app.ApiError):
                self.call('/api/login', dict(email='user@example.test', password='wrong-password-long', device=self.device))
        with self.assertRaises(app.ApiError) as error:
            self.call('/api/login', dict(email='user@example.test', password=self.password, device=self.device))
        self.assertEqual(error.exception.status, 429)

    def test_http_and_origin_boundary(self):
        server = app.ThreadingHTTPServer(('127.0.0.1', 0), app.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        url = f'http://127.0.0.1:{server.server_port}'
        try:
            for path in ('/', '/admin', '/portal.js', '/style.css', '/fonts/Vazirmatn-Regular.woff2'):
                with urllib.request.urlopen(url+path) as response:
                    self.assertEqual(response.status, 200)
                    self.assertIn("frame-ancestors 'none'", response.headers['Content-Security-Policy'])
            request = urllib.request.Request(url+'/api/status', data=b'{}', headers={'Content-Type':'application/json','Authorization':'Bearer '+self.token})
            with urllib.request.urlopen(request) as response:
                self.assertEqual(json.load(response)['email'], 'user@example.test')
            request.add_header('Origin', 'https://untrusted.example')
            with self.assertRaises(urllib.error.HTTPError) as error:
                urllib.request.urlopen(request)
            self.assertEqual(error.exception.code, 403)
        finally:
            server.shutdown()
            server.server_close()
            thread.join()


if __name__ == '__main__':
    unittest.main()
