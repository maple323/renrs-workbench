(function () {
	if (window.__RENRS_BRIDGE__) return;
	window.__RENRS_BRIDGE__ = true;
	const DESKTOP_BACKEND_MARK = Symbol.for("renrs.desktopBackendMark");
	const nativeFetch = window.fetch ? window.fetch.bind(window) : null;
	const pending = new Map();
	let seq = 0;

	function getIpc() {
		if (window.ipc) return window.ipc;
		if (
			window.webkit &&
			window.webkit.messageHandlers &&
			window.webkit.messageHandlers.ipc
		)
			return window.webkit.messageHandlers.ipc;
		return null;
	}

	window.__resolveFetch = function (payload) {
		const p = pending.get(payload.id);
		if (!p) return; // An abort, timeout or cancel may race with the last frames.
		try {
			switch (payload.kind) {
				case "fetch-all":
					if (p.stream) return;
					p.resolve(new Response(payload.body ?? null, {
						status: payload.status ?? 200,
						headers: payload.headers ?? {},
					}));
					p.finish();
					break;
				case "fetch-stream-respond":
					if (!p.stream || p.responded) return;
					p.responded = true;
					p.resolve(new Response(p.stream, {
						status: payload.status ?? 200,
						headers: payload.headers ?? {},
					}));
					break;
				case "fetch-stream-chunk":
					p.controller?.enqueue(new TextEncoder().encode(payload.lit));
					break;
				case "fetch-stream-end":
					if (!p.stream) return;
					if (!p.responded) throw new Error("renrs bridge: stream ended before response");
					p.controller.close();
					p.finish();
					break;
			}
		} catch (error) {
			p.fail(error);
		}
	};
	// Stop native streams when a document is replaced, even if nobody read them.
	window.addEventListener?.("pagehide", () => {
		for (const p of pending.values()) {
			p.fail(new DOMException("Document was closed.", "AbortError"));
		}
	});

	// 格式化输出 Body
	function serializeBody(b) {
		if (b == undefined || b == null) return null;
		if (typeof b === "string") return b;
		if (b instanceof URLSearchParams) return b.toString();
		if (b instanceof ArrayBuffer)
			return new TextDecoder().decode(new Uint8Array(b));
		if (ArrayBuffer.isView(b))
			return new TextDecoder().decode(
				new Uint8Array(b.buffer, b.byteOffset, b.byteLength),
			);
		if (typeof Blob !== "undefined" && b instanceof Blob)
			throw new Error("renrs bridge: Blob body not supported");
		if (typeof FormData !== "undefined" && b instanceof FormData)
			throw new Error("renrs bridge: FormData body not supported");
		return JSON.stringify(b);
	}
	// 格式化输出 Headers
	function normalizeHeaders(h) {
		if (!h) return null;
		if (typeof Headers !== "undefined" && h instanceof Headers) {
			let o = {};
			h.forEach(function (v, k) {
				o[k] = v;
			});
			return o;
		}
		if (Array.isArray(h)) {
			let o2 = {};
			h.forEach(function (kv) {
				o2[kv[0]] = kv[1];
			});
			return o2;
		}
		return h;
	}

	window.fetch = async function (input, init = {}) {
		let ipc = getIpc();
		// 如果非 wry 启动，则直接原生 fetch
		if (!ipc || !nativeFetch) return nativeFetch(input, init);
		let urlStr,
			reqMethod = null;
		if (typeof Request !== "undefined" && input instanceof Request) {
			urlStr = input.url;
			reqMethod = input.method;
		} else {
			urlStr = String(input);
		}
		let u = new URL(urlStr, location.href);
		// 只拦截本应用自定义协议下的 /api/* 和 ./api/；静态资源和外部 URL 一律放行走原生
		let internal = u.origin === location.origin || u.protocol === "renrs:";
		let pathname = u.pathname;
		if (
			!internal ||
			(!pathname.startsWith("/api/") && !pathname.startsWith("./api/"))
		) {
			return nativeFetch(input, init);
		}
		if (pathname.startsWith(".")) {
			pathname = pathname.slice(1);
		}
		let method = (
			((init && init.method) || reqMethod || "GET") + ""
		).toUpperCase();
		let body = serializeBody(init ? init.body : undefined);
		let headers = normalizeHeaders(init && init.headers);
		const id = ++seq;
		const streaming = init?.[DESKTOP_BACKEND_MARK]?.kind === "fetch-stream";
		const signal = init?.signal ?? (typeof Request !== "undefined" && input instanceof Request ? input.signal : null);
		const abortError = () => signal?.reason ?? new DOMException("Operation was aborted.", "AbortError");
		if (signal?.aborted) throw abortError();

		return new Promise((resolve, reject) => {
			let timer;
			const p = { resolve, finish, fail };
			function finish() {
				if (!pending.delete(id)) return false;
				clearTimeout(timer);
				signal?.removeEventListener("abort", abort);
				return true;
			}
			function cancel() {
				if (streaming) {
					// Rust only dispatches messages carrying the IPC envelope.
					try {
						ipc.postMessage(JSON.stringify({ __ipc: true, id, kind: "cancel" }));
					} catch {
						// The local request is already released if the WebView disconnected.
					}
				}
			}
			function fail(error) {
				if (!finish()) return;
				// Before headers, reject fetch. After headers, wake the body reader.
				reject(error);
				p.controller?.error(error);
				cancel();
			}
			function abort() {
				fail(abortError());
			}
			if (streaming) {
				p.stream = new ReadableStream({
					start(controller) { p.controller = controller; },
					cancel() { if (finish()) cancel(); },
				});
			}
			pending.set(id, p);
			try {
				signal?.addEventListener("abort", abort, { once: true });
				timer = setTimeout(() => {
					fail(new Error("renrs bridge: ipc timeout for " + u.pathname));
				}, streaming ? 300000 : 30000);
				ipc.postMessage(JSON.stringify({
					__ipc: true,
					id,
					kind: streaming ? "fetch-stream" : "fetch-all",
					method,
					path: pathname,
					query: u.search || "",
					headers,
					body,
				}));
			} catch (error) {
				if (finish()) reject(error);
			}
		});
	};
})();
