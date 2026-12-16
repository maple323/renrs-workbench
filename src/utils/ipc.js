(function () {
	if (window.__RENRS_BRIDGE__) return;
	window.__RENRS_BRIDGE__ = true;
	const DESKTOP_BACKEND_MARK = Symbol.for("renrs.desktopBackendMark");
	const nativeFetch = window.fetch ? window.fetch.bind(window) : null;
	let pending = new Map();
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
		const id = payload.id;
		const kind = payload.kind;
		if (kind.endsWith("all")) {
			const p = pending.get(id);
			if (!p) return;
			pending.delete(id);
			const body = payload.body == null ? "" : payload.body;
			p.resolve(
				new Response(body, {
					status: payload.status || 200,
					headers: payload.headers || {},
				}),
			);
		} else if (kind.endsWith("stream-respond")) {
			const s = pending.get(id);
			if (s)
				s.resolve(
					new Response(s.stream, {
						status: payload.status || 200,
						headers: payload.headers,
					}),
				);
		} else if (kind.endsWith("stream-chunk")) {
			const s = pending.get(id);
			console.log(payload.lit);
			if (s) s.controller.enqueue(new TextEncoder().encode(payload.lit));
		} else if (kind.endsWith("stream-end")) {
			const s = pending.get(id);
			if (s) {
				s.controller.close();
				pending.delete(id);
			}
		}
	};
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
		let id = ++seq;

		let kind = init?.[DESKTOP_BACKEND_MARK]?.kind ?? "fetch-all";
		if (kind === "fetch-all") {
			return new Promise(function (resolve, reject) {
				pending.set(id, { resolve: resolve });
				ipc.postMessage(
					JSON.stringify({
						__ipc: true,
						id: id,
						kind: "fetch-all",
						method: method,
						path: pathname,
						query: u.search || "",
						headers: headers,
						body: body,
					}),
				);
				// 兜底：Rust 忘了回推时别让 await 永久挂死，普通的 30 秒结束
				setTimeout(function () {
					if (pending.has(id)) {
						pending.delete(id);
						reject(
							new Error(
								"renrs bridge: ipc timeout for " + u.pathname,
							),
						);
					}
				}, 30000);
			});
		} else {
			// 可取消的流
			let controller;
			const stream = new ReadableStream({
				start(c) {
					controller = c;
				},
				cancel() {
					ipc.postMessage(JSON.stringify({ id, kind: "cancel" }));
					pending.delete(id);
				},
			});
			if (init.signal) {
				if (init.signal.aborted)
					throw new DOMException(
						"Operation was aborted.",
						"AbortError",
					);
				init.signal.addEventListener(
					"abort",
					() => {
						controller.error(
							new DOMException(
								"Operation was aborted.",
								"AbortError",
							),
						);
						ipc.postMessage(JSON.stringify({ id, kind: "cancel" }));
						pending.delete(id);
					},
					{ once: true },
				);
			}
			return new Promise((resolve, reject) => {
				pending.set(id, {
					stream: stream,
					controller: controller,
					resolve: resolve,
				});
				ipc.postMessage(
					JSON.stringify({
						__ipc: true,
						id: id,
						kind: "fetch-stream",
						path: pathname,
						query: u.search || "",
						method: method,
						headers: headers,
						body: body,
					}),
				);
				// 兜底：流式的 5 分钟结束
				setTimeout(function () {
					if (pending.has(id)) {
						pending.delete(id);
						reject(
							new Error(
								"renrs bridge: ipc timeout for " + u.pathname,
							),
						);
					}
				}, 300000);
			});
		}
	};
})();
