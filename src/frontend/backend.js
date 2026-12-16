function requestFullscreen(element) {
	if (element.requestFullscreen) {
		return element.requestFullscreen();
	} else if (element.webkitRequestFullScreen) {
		return element.webkitRequestFullScreen();
	} else if (element.mozRequestFullScreen) {
		return element.mozRequestFullScreen();
	} else if (element.msRequestFullscreen) {
		return element.msRequestFullscreen();
	} else {
		return Promise.reject(
			new Error("Fullscreen not supported in request.."),
		);
	}
}
function exitFullscreen() {
	if (document.exitFullscreen) {
		return document.exitFullscreen();
	} else if (document.webkitExitFullscreen) {
		return document.webkitExitFullscreen();
	} else if (document.mozCancelFullScreen) {
		return document.mozCancelFullScreen();
	} else if (document.msExitFullscreen) {
		return document.msExitFullscreen();
	} else {
		return Promise.reject(new Error("Fullscreen not supported in exit.."));
	}
}
function isFullscreen() {
	return !!(
		document.fullscreenElement ||
		document.webkitFullscreenElement ||
		document.mozFullScreenElement ||
		document.msFullscreenElement
	);
}
async function willFullscreen(isFullscreenValue) {
	const res = await fetch(`/api/fullscreen`, {
		method: "PUT",
		body: isFullscreenValue ? "1" : "0",
	});
	if (res.status === 200) {
		return true;
	} else {
		return false;
	}
}
async function exitWindow() {
	const res = await fetch(`/api/exit`, {
		method: "PUT",
	});
	if (res.status === 200) {
		return true;
	} else {
		return false;
	}
}
// 前端解析 SSE 事件，需要先 fetch 一遍，并传入 await fetch。
// 随后可以使用 for await 语法糖遍历当前 SSE 事件。

const DESKTOP_BACKEND_MARK = Symbol.for("renrs.desktopBackendMark");

async function* sseEvents(response) {
	if (!response.ok) throw new Error(`HTTP ${response.status}`);
	const reader = response.body.getReader();
	const decoder = new TextDecoder("utf-8");
	let buffer = "";
	let dataLines = [];
	let eventName = "";
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			let nl;
			while ((nl = buffer.indexOf("\n")) !== -1) {
				let line = buffer.slice(0, nl);
				buffer = buffer.slice(nl + 1);
				if (line.endsWith("\r")) line = line.slice(0, -1);
				if (line === "") {
					// 空行，读取事件
					if (dataLines.length > 0) {
						yield {
							event: eventName || "message",
							data: dataLines.join("\n"),
						};
					}
					dataLines = [];
					eventName = "";
					continue;
				}
				if (line.startsWith(":")) continue;
				const colon = line.indexOf(":");
				if (colon === -1) continue;
				const field = line.slice(0, colon);
				let val = line.slice(colon + 1);
				if (val.startsWith(" ")) val = val.slice(1);
				if (field === "data") dataLines.push(val);
				else if (field === "event") eventName = val;
			}
		}
		// 容错：流结束时残留的最后一个事件
		if (dataLines.length > 0) {
			yield { event: eventName || "message", data: dataLines.join("\n") };
		}
	} finally {
		reader.cancel().catch(() => {});
	}
}
