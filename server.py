"""Local-only Agent Flow: standard library HTTP, NDJSON, Chat Completions."""
import argparse
import http.client
import ipaddress
import ssl
import json
import socket
import urllib.error
import urllib.parse
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).parent
MAX_RESPONSE = 2_000_000
STATIC_PATHS = ('/', '/index.html', '/style.css', '/app.js', '/simulation.js')

ROLES = ('planner', 'executor', 'reviewer')
ERROR_MESSAGES = {
    'authentication': 'API key tidak valid atau akses ditolak (401/403).',
    'rate_limit': 'Rate limit atau kuota habis (429).',
    'endpoint_model': 'Endpoint, model, atau parameter tidak tersedia/didukung.',
    'upstream_http': 'Provider gagal atau mengirim redirect; redirect tidak diikuti.',
    'timeout': 'Timeout API (60 detik per operasi jaringan).',
    'network': 'Koneksi API gagal. Periksa DNS, TLS, atau jaringan.',
    'unsafe_endpoint': 'Endpoint ditolak: wajib HTTPS dan alamat IP publik, tanpa userinfo, query, fragment, atau redirect.',
    'invalid_response': 'Respons bukan Chat Completions teks yang valid atau melebihi 2 MB.',
    'invalid_review': 'Reviewer wajib memberikan JSON dengan approved boolean dan feedback string. Hasil TIDAK disetujui otomatis.',
    'provider_error': 'Panggilan provider gagal; detail mentah tidak ditampilkan demi keamanan key.'
}


class FlowError(Exception):
    def __init__(self, code, message, role=None):
        super().__init__(message)
        self.code, self.role = code, role


def public_address(value):
    try:
        address = ipaddress.ip_address(value)
    except ValueError:
        return False
    if not address.is_global or address.is_multicast or address.is_reserved:
        return False
    # Conservative exclusions cover transition/special-use ranges across Python versions.
    denied = ('192.0.0.0/24', '192.88.99.0/24') if address.version == 4 else (
        '2001::/23', '2002::/16', '3fff::/20')
    if address.version == 6 and address not in ipaddress.ip_network('2000::/3'):
        return False
    return not any(address in ipaddress.ip_network(net) for net in denied)


def endpoint_url(value):
    value = value.strip().rstrip('/')
    try:
        # urlsplit otherwise silently strips some controls. Reject them first.
        if not value or any(ord(c) <= 32 or ord(c) == 127 for c in value) or any(c in value for c in ('\\', '?', '#')):
            raise ValueError()
        parts = urllib.parse.urlsplit(value)
        port = parts.port
        host = parts.hostname
        if parts.scheme != 'https' or not host or '@' in parts.netloc or parts.username is not None or parts.password is not None:
            raise ValueError()
        if '%' in host or (port is not None and not 1 <= port <= 65535):
            raise ValueError()
        try:
            literal = ipaddress.ip_address(host)
        except ValueError:
            normalized = host.rstrip('.').encode('idna').decode('ascii').lower()
            if normalized == 'localhost' or normalized.endswith(('.localhost', '.local', '.internal')) or '.' not in normalized:
                raise ValueError()
            if any(not label or len(label) > 63 or label[0] == '-' or label[-1] == '-' or
                   any(not (c.isalnum() or c == '-') for c in label) for label in normalized.split('.')):
                raise ValueError()
            host = normalized
        else:
            if not public_address(str(literal)):
                raise ValueError()
            host = '[' + str(literal) + ']' if literal.version == 6 else str(literal)
        netloc = host + (':' + str(port) if port else '')
        path = parts.path.rstrip('/')
        if not path:
            path = '/v1/chat/completions'
        elif not path.endswith('/chat/completions'):
            path += '/chat/completions'
        return urllib.parse.urlunsplit(('https', netloc, path, '', ''))
    except (ValueError, UnicodeError):
        raise FlowError('unsafe_endpoint', ERROR_MESSAGES['unsafe_endpoint']) from None


def resolve_configs(body):
    overrides = body.get('agents', {})
    if not isinstance(overrides, dict) or any(role not in ROLES for role in overrides):
        raise FlowError('invalid_config', 'agents harus objek dengan peran planner, executor, reviewer.')
    def field(obj, name, role=None):
        value = obj.get(name, '')
        if not isinstance(value, str):
            raise FlowError('invalid_config', 'Kolom konfigurasi harus berupa teks.', role)
        return value.strip()
    main = {name: field(body, name) for name in ('api_key', 'base_url', 'model')}
    configs = {}
    for role in ROLES:
        custom = overrides.get(role, {})
        if not isinstance(custom, dict):
            raise FlowError('invalid_config', 'Konfigurasi agent harus objek.', role)
        resolved = {name: field(custom, name, role) or main[name] for name in main}
        missing = [name for name, value in resolved.items() if not value]
        if missing:
            raise FlowError('invalid_config', 'Konfigurasi efektif belum lengkap: ' + ', '.join(missing) + '.', role)
        if any(ord(c) < 33 or ord(c) > 126 for c in resolved['api_key']):
            raise FlowError('invalid_config', 'Key harus ASCII tanpa spasi atau karakter kontrol.', role)
        if any(ord(c) < 32 for c in resolved['model']):
            raise FlowError('invalid_config', 'Model mengandung karakter kontrol.', role)
        try:
            endpoint = endpoint_url(resolved['base_url'])
        except FlowError as error:
            raise FlowError(error.code, ERROR_MESSAGES[error.code], role) from None
        configs[role] = {'api_key': resolved['api_key'], 'endpoint': endpoint, 'model': resolved['model']}
    return configs


def public_addresses(host, port):
    try:
        records = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError:
        raise FlowError('network', ERROR_MESSAGES['network']) from None
    if not records or any(not public_address(record[4][0]) for record in records):
        raise FlowError('unsafe_endpoint', ERROR_MESSAGES['unsafe_endpoint'])
    return records


class PinnedHTTPSConnection(http.client.HTTPSConnection):
    """Connect only to prevalidated IPs; TLS still validates the original hostname."""
    def __init__(self, host, port, records):
        super().__init__(host, port, timeout=60, context=ssl.create_default_context())
        self.records = records

    def connect(self):
        last_error = None
        for family, kind, protocol, _, sockaddr in self.records:
            connection = socket.socket(family, kind, protocol)
            try:
                connection.settimeout(self.timeout)
                connection.connect(sockaddr)  # numeric IP; no second DNS resolution
                self.sock = self._context.wrap_socket(connection, server_hostname=self.host)
                return
            except OSError as error:
                connection.close()
                last_error = error
        if last_error:
            raise last_error
        raise OSError('No permitted address')


def provider_request(endpoint, payload, key):
    # Resolve and validate before sending headers. No proxies, redirects, or retries.
    endpoint = endpoint_url(endpoint)
    parts = urllib.parse.urlsplit(endpoint)
    records = public_addresses(parts.hostname, parts.port or 443)
    connection = PinnedHTTPSConnection(parts.hostname, parts.port or 443, records)
    try:
        connection.request('POST', parts.path, body=payload, headers={
            'Content-Type': 'application/json', 'Accept': 'application/json',
            'Authorization': 'Bearer ' + key
        })
        response = connection.getresponse()
        status = response.status
        if status != 200:
            # Never read/display raw provider error bodies or Location headers.
            return status, b''
        return status, response.read(MAX_RESPONSE + 1)
    finally:
        connection.close()


def chat(config, role, data):
    instructions = {
        'planner': 'Anda Planner. Buat rencana ringkas dan kriteria selesai untuk tugas pengguna. Jangan menjalankan kode atau alat.',
        'executor': 'Anda Executor. Buat hasil/draf sesuai tugas dan rencana. Jika ada feedback Reviewer, perbaiki draf. Kembalikan hasil teks, jangan mengaku mengeksekusi alat.',
        'reviewer': 'Anda Reviewer. Nilai draf terhadap tugas dan rencana. Kembalikan HANYA objek JSON valid dengan tepat field approved (boolean) dan feedback (string). Jangan gunakan Markdown atau code fence. Tolak jika kriteria belum dipenuhi.'
    }
    payload = json.dumps({'model': config['model'], 'stream': False, 'messages': [
        {'role': 'system', 'content': instructions[role]},
        {'role': 'user', 'content': json.dumps(data, ensure_ascii=False)}
    ]}).encode('utf-8')
    try:
        code, raw = provider_request(config['endpoint'], payload, config['api_key'])
        if code != 200:
            category = 'authentication' if code in (401, 403) else 'rate_limit' if code == 429 else 'endpoint_model' if code in (400, 404, 405, 422) else 'upstream_http'
            raise FlowError(category, ERROR_MESSAGES[category])
        if len(raw) > MAX_RESPONSE:
            raise FlowError('invalid_response', 'Respons API terlalu besar (maksimal 2 MB).')
        result = json.loads(raw.decode('utf-8'))
        choice = result['choices'][0]
        if choice.get('finish_reason') not in ('stop', None):
            raise FlowError('invalid_response', 'Respons model terpotong, ditolak, atau bukan respons teks selesai.')
        content = choice['message']['content']
        if not isinstance(content, str) or not content.strip():
            raise ValueError()
        return content
    except (TimeoutError, socket.timeout):
        raise FlowError('timeout', 'API timeout setelah menunggu hingga 60 detik per operasi jaringan.') from None
    except (urllib.error.URLError, OSError):
        raise FlowError('network', 'Koneksi API gagal. Periksa jaringan, TLS, dan endpoint.') from None
    except (ValueError, KeyError, IndexError, TypeError, UnicodeError):
        raise FlowError('invalid_response', 'Respons API bukan Chat Completions teks yang valid.') from None


def unique_json_fields(pairs):
    values = {}
    for name, value in pairs:
        if name in values:
            raise ValueError('Duplicate JSON field')
        values[name] = value
    return values


def orchestrate(configs, task, send, call=chat, secrets=()):
    state = dict.fromkeys(('planner', 'executor', 'reviewer'), 'idle')
    sequence = 0
    all_keys = {key.strip() for key in secrets if isinstance(key, str) and key.strip()} | {config['api_key'] for config in configs.values()}
    all_keys.discard('')
    def invoke(role, data):
        try:
            return call(configs[role], role, data)
        except FlowError as error:
            raise FlowError(error.code, ERROR_MESSAGES.get(error.code, ERROR_MESSAGES['provider_error']), role) from None
        except Exception:
            raise FlowError('provider_error', ERROR_MESSAGES['provider_error'], role) from None
    def emit(kind, **data):
        nonlocal sequence
        sequence += 1
        event = {'type': kind, 'sequence': sequence, 'simulated': False, 'state': state.copy(), **data}
        # Defense in depth: even provider-echoed secrets never reach event logs/UI.
        def redact(value):
            if isinstance(value, str):
                for key in sorted(all_keys, key=len, reverse=True):
                    value = value.replace(key, '[REDACTED]').replace(json.dumps(key)[1:-1], '[REDACTED]')
                return value
            if isinstance(value, dict):
                return {k: redact(v) for k, v in value.items()}
            return value
        # Protocol identifiers/state are fixed metadata, not provider-controlled text.
        for name in ('message', 'final'):
            if name in event:
                event[name] = redact(event[name])
        send(event)
    def status(agent, value):
        state[agent] = value
        emit('status_changed', agent=agent, status=value)
    def handoff(source, target, revision):
        status(source, 'handoff')
        emit('handoff', agent=source, **{'from': source}, to=target, revision=revision, delivery='package', message='Hasil diteruskan ke ' + target)
        status(source, 'done' if source != 'reviewer' else 'idle')
    def output(agent, text, revision=0, **extra):
        emit('agent_output', agent=agent, message=text, revision=revision, **extra)
    try:
        emit('task_started', message='Proses API nyata dimulai. Keluaran belum disetujui.')
        status('planner', 'thinking')
        plan = invoke('planner', {'task': task})
        output('planner', plan)
        handoff('planner', 'executor', 0)
        draft = ''
        feedback = ''
        for revision in range(3):
            status('executor', 'working')
            draft = invoke('executor', {'task': task, 'plan': plan, 'previous_draft': draft, 'feedback': feedback, 'revision': revision})
            output('executor', draft, revision)
            handoff('executor', 'reviewer', revision)
            status('reviewer', 'thinking')
            raw_review = invoke('reviewer', {'task': task, 'plan': plan, 'draft': draft, 'revision': revision})
            try:
                review = json.loads(raw_review, object_pairs_hook=unique_json_fields)
                if not isinstance(review, dict) or set(review) != {'approved', 'feedback'} or type(review['approved']) is not bool or not isinstance(review['feedback'], str):
                    raise ValueError()
            except (ValueError, TypeError):
                raise FlowError('invalid_review', ERROR_MESSAGES['invalid_review'], 'reviewer') from None
            feedback = review['feedback']
            output('reviewer', feedback, revision, approved=review['approved'])
            if review['approved'] or revision == 2:
                status('reviewer', 'done')
                emit('task_completed', approved=review['approved'], revisions=revision, final=draft,
                     message='Hasil disetujui Reviewer.' if review['approved'] else 'Batas 2 revisi tercapai. Hasil terakhir BELUM DISETUJUI.')
                return
            emit('rework_requested', agent='reviewer', **{'from': 'reviewer'}, to='executor', revision=revision+1, message=feedback)
            handoff('reviewer', 'executor', revision+1)
    except FlowError as error:
        role = error.role or 'system'
        emit('error', agent=role, code=error.code, message=role.title() + ': ' + str(error), approved=False)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, *args):
        # No request bodies, URLs, upstream responses, or API keys in server logs.
        pass

    def do_GET(self):
        if self.path == '/api/capabilities':
            payload = b'{"per_agent_config":1,"endpoint_policy":"public-https"}'
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            if self.command != 'HEAD':
                self.wfile.write(payload)
            return
        if self.path not in STATIC_PATHS:
            self.send_error(404)
            return
        super().do_GET()

    def do_HEAD(self):
        if self.path == '/api/capabilities':
            self.do_GET()
            return
        if self.path not in STATIC_PATHS:
            self.send_error(404)
            return
        super().do_HEAD()

    def do_POST(self):
        if self.path != '/api/run':
            self.send_error(404)
            return
        if self.headers.get('Host') not in ('127.0.0.1:%s' % self.server.server_port, 'localhost:%s' % self.server.server_port):
            self.send_error(403)
            return
        origin = self.headers.get('Origin')
        if origin and origin not in ('http://127.0.0.1:%s' % self.server.server_port, 'http://localhost:%s' % self.server.server_port):
            self.send_error(403)
            return
        self.connection.settimeout(70)
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 128_000 or self.headers.get_content_type() != 'application/json':
                raise FlowError('invalid_request', 'Kirim JSON maksimal 128 KB.')
            body = json.loads(self.rfile.read(length).decode('utf-8'))
            if not isinstance(body, dict):
                raise ValueError()
            if not isinstance(body.get('task'), str) or not body['task'].strip():
                raise FlowError('invalid_config', 'Tugas wajib diisi.')
            configs = resolve_configs(body)
            secrets = [body.get('api_key', '')] + [value.get('api_key', '') for value in body.get('agents', {}).values() if isinstance(value, dict)]
            task = body['task']
        except (ValueError, UnicodeError, FlowError) as error:
            message = ((error.role.title() + ': ' if error.role else '') + str(error)) if isinstance(error, FlowError) else 'Body JSON tidak valid.'
            payload = json.dumps({'error': message}).encode('utf-8')
            self.send_response(400)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        self.send_response(200)
        self.send_header('Content-Type', 'application/x-ndjson; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Connection', 'close')
        self.end_headers()
        self.close_connection = True
        last_sequence = 0
        last_state = dict.fromkeys(ROLES, 'idle')
        def send(event):
            nonlocal last_sequence, last_state
            last_sequence = event.get('sequence', last_sequence + 1)
            last_state = event.get('state', last_state)
            event = {'sequence': last_sequence, 'state': last_state, 'simulated': False, **event}
            self.wfile.write((json.dumps(event, ensure_ascii=False)+'\n').encode('utf-8'))
            self.wfile.flush()
        try:
            orchestrate(configs, task, send, secrets=secrets)
        except (BrokenPipeError, ConnectionError, OSError):
            # Browser disconnected. Stop on the next attempted event write.
            pass
        except Exception:
            try:
                send({'type': 'error', 'agent': 'system', 'code': 'internal', 'message': 'Kesalahan internal backend. Proses tidak disetujui.', 'approved': False})
            except OSError:
                pass
        finally:
            body.clear()
            configs.clear()
            secrets.clear()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Agent Flow local server')
    parser.add_argument('--port', type=int, default=8000)
    args = parser.parse_args()
    with ThreadingHTTPServer(('127.0.0.1', args.port), Handler) as server:
        print('Agent Flow: http://127.0.0.1:%s' % args.port, flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
