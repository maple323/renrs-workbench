const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../src/utils/ipc.js'), 'utf8');
const mark = Symbol.for('renrs.desktopBackendMark');

function bridge() {
	const requests = [];
	const passthrough = [];
	const window = {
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
		setTimeout() {},
	});
	return { window, requests, passthrough };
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
