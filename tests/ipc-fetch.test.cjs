const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../src/utils/ipc.js'), 'utf8');
const mark = Symbol.for('renrs.desktopBackendMark');

function bridge() {
	const requests = [];
	const timers = new Map();
	const passthrough = [];
	const window = {
		addEventListener(name, fn) { this[name] = fn; },
		fetch(url, init) {
			passthrough.push({ url, init });
			return Promise.resolve(new Response('native fetch'));
		},
		ipc: {
			postMessage(message) {
				requests.push(JSON.parse(message));
			},
		},
	};
	vm.runInNewContext(source, {
		window,
		location: new URL('http://renrs.localhost/'),
		URL, URLSearchParams, Request, Response, Headers, ReadableStream,
		TextEncoder, TextDecoder, ArrayBuffer, console: { log() {} },
		DOMException,
		setTimeout(callback, duration) {
			timers.set(callback, duration);
			return callback;
		},
		clearTimeout(callback) { timers.delete(callback); },
	});
	return { window, requests, passthrough, timers };
}

test('unmarked app requests use fetch-all by default', async () => {
	const { window, requests } = bridge();
	const request = window.fetch('/api/get_copywriting_binary');
	if (!requests.length) await request;
	assert.equal(requests[0]?.kind, 'fetch-all');
	assert.equal(requests[0].method, 'GET');
	window.__resolveFetch({ id: requests[0].id, kind: 'fetch-all', status: 200, body: '{"ok":true}' });
	assert.deepEqual(await (await request).json(), { ok: true });
});

test('unmarked requests preserve an explicit method and body', async () => {
	const { window, requests } = bridge();
	const request = window.fetch('/api/fullscreen', { method: 'PUT', body: '1' });
	if (!requests.length) await request;
	assert.equal(requests[0]?.kind, 'fetch-all');
	assert.equal(requests[0].method, 'PUT');
	assert.equal(requests[0].body, '1');
	window.__resolveFetch({ id: requests[0].id, kind: 'fetch-all', status: 200, body: 'ok' });
	assert.equal(await (await request).text(), 'ok');
});

test('explicit opt-in still streams, and a non-API path still uses native fetch', async () => {
	const { window, requests, passthrough } = bridge();
	const request = window.fetch('/api/test_receive_stream', { [mark]: { kind: 'fetch-stream' } });
	assert.equal(requests[0]?.kind, 'fetch-stream');
	const { id } = requests[0];
	window.__resolveFetch({ id, kind: 'fetch-stream-respond', status: 200, headers: { 'Content-Type': 'text/event-stream' } });
	window.__resolveFetch({ id, kind: 'fetch-stream-chunk', lit: 'data: ok\n\n' });
	window.__resolveFetch({ id, kind: 'fetch-stream-end' });
	assert.equal(await (await request).text(), 'data: ok\n\n');
	assert.equal(await (await window.fetch('/index.css')).text(), 'native fetch');
	assert.equal(passthrough.length, 1);
});

test('reader cancellation uses the IPC envelope and ignores later frames', async () => {
	const { window, requests, timers } = bridge();
	const request = window.fetch('/api/test_receive_stream', { [mark]: { kind: 'fetch-stream' } });
	const { id } = requests[0];
	window.__resolveFetch({ id, kind: 'fetch-stream-respond', status: 200 });
	await (await request).body.cancel();
	assert.deepEqual(requests[1], { __ipc: true, id, kind: 'cancel' });
	assert.equal(timers.size, 0);
	window.__resolveFetch({ id, kind: 'fetch-stream-chunk', lit: 'late' });
	window.__resolveFetch({ id, kind: 'fetch-stream-end' });
	assert.equal(requests.length, 2);
});

test('abort rejects before headers, including ordinary requests', async () => {
	for (const kind of ['fetch-all', 'fetch-stream']) {
		const { window, requests, timers } = bridge();
		const abort = new AbortController();
		const request = window.fetch('/api/test', { signal: abort.signal, [mark]: { kind } });
		abort.abort();
		assert.equal(timers.size, 0);
		await assert.rejects(request, { name: 'AbortError' });
		if (kind === 'fetch-stream') assert.deepEqual(requests[1], { __ipc: true, id: requests[0].id, kind: 'cancel' });
		await assert.rejects(window.fetch('/api/test', { signal: abort.signal }), { name: 'AbortError' });
		assert.equal(requests.length, kind === 'fetch-stream' ? 2 : 1);
	}
});

test('stalled stream fails its reader and releases timer and listener', async () => {
	const { window, requests, timers } = bridge();
	const abort = new AbortController();
	const request = window.fetch('/api/test', { signal: abort.signal, [mark]: { kind: 'fetch-stream' } });
	const { id } = requests[0];
	window.__resolveFetch({ id, kind: 'fetch-stream-respond', status: 200 });
	const body = (await request).text();
	const [expire] = timers.keys();
	expire();
	assert.equal(timers.size, 0);
	await assert.rejects(body, /timeout/);
	abort.abort();
	assert.deepEqual(requests.slice(1), [{ __ipc: true, id, kind: 'cancel' }]);
});

test('completed requests release timer and abort listener; failed sends do not linger', async () => {
	const { window, requests, timers } = bridge();
	const abort = new AbortController();
	const req = window.fetch('/api/test', { signal: abort.signal, [mark]: { kind: 'fetch-stream' } });
	const { id } = requests[0];
	window.__resolveFetch({ id, kind: 'fetch-stream-respond', status: 200 });
	window.__resolveFetch({ id, kind: 'fetch-stream-end' });
	assert.equal(await (await req).text(), '');
	assert.equal(timers.size, 0);
	abort.abort();
	assert.equal(requests.length, 1);
	const normal = window.fetch('/api/test');
	window.__resolveFetch({ id: requests[1].id, kind: 'fetch-all', body: 'ok', status: 200 });
	assert.equal(await (await normal).text(), 'ok');
	assert.equal(timers.size, 0);
	window.ipc.postMessage = () => { throw new Error('disconnected'); };
	for (const kind of ['fetch-all', 'fetch-stream']) {
		await assert.rejects(window.fetch('/api/test', { [mark]: { kind } }), /disconnected/);
		assert.equal(timers.size, 0);
	}
});

test('aborting after stream headers rejects a waiting read and cancels only once', async () => {
	const { window, requests, timers } = bridge();
	const abort = new AbortController();
	const request = window.fetch('/api/test', { signal: abort.signal, [mark]: { kind: 'fetch-stream' } });
	const { id } = requests[0];
	window.__resolveFetch({ id, kind: 'fetch-stream-respond', status: 200 });
	const reader = (await request).body.getReader();
	const read = reader.read();
	abort.abort();
	await assert.rejects(read, { name: 'AbortError' });
	window.__resolveFetch({ id, kind: 'fetch-stream-end' });
	assert.deepEqual(requests.slice(1), [{ __ipc: true, id, kind: 'cancel' }]);
	assert.equal(timers.size, 0);
});

test('a rejected response does not strand the pending request', async () => {
	const { window, requests, timers } = bridge();
	const req = window.fetch('/api/test');
	window.__resolveFetch({ id: requests[0].id, kind: 'fetch-all', status: 0, body: 'bad' });
	await assert.rejects(req, { name: 'RangeError' });
	assert.equal(timers.size, 0);
});

test('early stream end rejects instead of losing the pending fetch', async () => {
	const { window, requests, timers } = bridge();
	const req = window.fetch('/api/test', { [mark]: { kind: 'fetch-stream' } });
	window.__resolveFetch({ id: requests[0].id, kind: 'fetch-stream-end' });
	await assert.rejects(req, /ended before response/);
	assert.equal(timers.size, 0);
});

test('navigating away releases pending requests and native streams', async () => {
	const { window, requests, timers } = bridge();
	const normal = window.fetch('/api/test');
	const stream = window.fetch('/api/test', { [mark]: { kind: 'fetch-stream' } });
	window.pagehide();
	await assert.rejects(normal, { name: 'AbortError' });
	await assert.rejects(stream, { name: 'AbortError' });
	assert.equal(timers.size, 0);
	assert.deepEqual(requests.slice(2), [{ __ipc: true, id: requests[1].id, kind: 'cancel' }]);
});
