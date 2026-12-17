use super::*;
use crate::steamworks::steamworks::unlock_achievement;
use std::time::Duration;
#[path = "stream_tasks.rs"]
mod stream_tasks;
use stream_tasks::Streams;
use tao::{
    event::{Event, StartCause, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy, EventLoopWindowTarget},
    window::{Window, WindowBuilder},
};
use wry::{WebView, WebViewBuilder, http::Response};
#[derive(PartialEq, Eq)]
enum UserEvent {
    ExitWindow,
    FullScreen,
    ExitScreen,
    IpcResponse { payload: String },
    UnlockSteamAchievement { name: String },
}
pub fn run() {
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let event_proxy = event_loop.create_proxy();
    log::info!("get backend signal, start init window!");
    let mut window = None;
    let mut webview = None;
    event_loop.run(move |event, event_loop, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::NewEvents(StartCause::Init) => {
                let startup = build_window(event_loop).and_then(|win| {
                    let view = build_webview(&win, event_proxy.clone())?;
                    Ok((win, view))
                });
                match startup {
                    Ok((win, view)) => {
                        window.replace(win);
                        webview.replace(view);
                        if let Err(err) = crate::steamworks::steamworks::init() {
                            log::warn!(
                                "Steamworks unavailable; running without achievements: {err:?}"
                            );
                        }
                    }
                    Err(err) => {
                        log::error!("Cannot open Ren’Rs WebView: {err}");
                        *control_flow = ControlFlow::Exit;
                    }
                }
            }
            Event::WindowEvent {
                event: WindowEvent::CloseRequested { .. },
                ..
            } => {
                webview.take();
                *control_flow = ControlFlow::Exit;
            }
            Event::UserEvent(UserEvent::ExitWindow) => {
                webview.take();
                *control_flow = ControlFlow::Exit;
            }
            Event::UserEvent(UserEvent::FullScreen) => {
                if let Some(window) = window.as_ref() {
                    window.set_fullscreen(Some(tao::window::Fullscreen::Borderless(None)));
                }
            }
            Event::UserEvent(UserEvent::ExitScreen) => {
                if let Some(window) = window.as_ref() {
                    window.set_fullscreen(None);
                }
            }
            Event::UserEvent(UserEvent::UnlockSteamAchievement { name }) => {
                if let Err(e) = unlock_achievement(name.as_str()) {
                    log::error!("Error: Steam unlock achievement error: {:?}", e);
                };
            }
            Event::UserEvent(UserEvent::IpcResponse { payload }) => {
                if let Some(webview) = webview.as_ref() {
                    let js = format!("window.__resolveFetch({});", payload);
                    let _ = webview.evaluate_script(&js);
                }
            }
            _ => (),
        }
    });
}

// 使用 IPC 进行通信。
fn handle_ipc(event_proxy: EventLoopProxy<UserEvent>, tasks: Streams, msg: &str) {
    use serde_json::Value;
    let msg: Value = serde_json::from_str(msg).unwrap_or(Value::Null);
    if msg.get("__ipc") != Some(&Value::Bool(true)) {
        return;
    }
    let id = msg["id"].as_u64().unwrap_or(0);
    let kind = msg["kind"].as_str().unwrap_or("fetch_all");
    match kind {
        // 取消流式路由
        "cancel" => tasks.cancel(id),
        // 普通 fetch 路由
        "fetch-all" => {
            let method = msg["method"].as_str().unwrap_or("GET").to_string();
            let path = msg["path"].as_str().unwrap_or("/").to_string();
            let query = msg["query"].as_str().unwrap_or("").to_string();
            let body = msg["body"].as_str().unwrap_or("").to_string();
            let (status, headers, resp_body): (u16, Value, String) = match path.as_str() {
                "/api/exit" => {
                    let _ = event_proxy.send_event(UserEvent::ExitWindow);
                    (
                        200,
                        serde_json::json!({"Content-Type": "text/plain"}),
                        "200".into(),
                    )
                }
                #[cfg(not(any(target_os = "android", target_os = "ios")))]
                "/api/fullscreen" => {
                    let _ = event_proxy.send_event(if body == "1" {
                        UserEvent::FullScreen
                    } else {
                        UserEvent::ExitScreen
                    });
                    (
                        200,
                        serde_json::json!({"Content-Type": "text/plain"}),
                        "200".into(),
                    )
                }
                "/api/echo" => (
                    200,
                    serde_json::json!({"Content-Type": "application/json"}),
                    serde_json::json!({
                        "method": method, "path": path, "query": query, "body": body
                    })
                    .to_string(),
                ),
                "/api/unlock_achievement" => {
                    let _ =
                        event_proxy.send_event(UserEvent::UnlockSteamAchievement { name: body });
                    (
                        200,
                        serde_json::json!({"Content-Type": "text/plain"}),
                        "200".into(),
                    )
                }
                "/api/init_backend" => {
                    let headers = serde_json::json!({"Content-Type": "application/json"});
                    let (status, result) = if method != "POST" {
                        (
                            405,
                            serde_json::json!({"error": "请使用 POST 检查游戏包。"}),
                        )
                    } else {
                        match package::Inspection::begin(body) {
                            Err(reply) => reply,
                            Ok(job) => {
                                // Do not block the WebView event loop on disk I/O or decryption.
                                let proxy = event_proxy.clone();
                                let reply_headers = headers.clone();
                                let worker = std::thread::Builder::new()
                                    .name("rrs-inspection".into())
                                    .spawn(move || {
                                        let (status, result) = job.run();
                                        let payload = serde_json::json!({
                                            "id": id, "kind": "fetch-all", "status": status,
                                            "headers": reply_headers, "body": result.to_string(),
                                        });
                                        let _ = proxy.send_event(UserEvent::IpcResponse {
                                            payload: payload.to_string(),
                                        });
                                    });
                                if worker.is_ok() {
                                    return;
                                }
                                package::unavailable()
                            }
                        }
                    };
                    (status, headers, result.to_string())
                }
                _ => (
                    404,
                    serde_json::json!({"Content-Type": "text/plain"}),
                    format!("ipc: no route for {}", path),
                ),
            };
            // A one-shot response never needs a cancellation handle.
            // 将返回值往回推
            let payload = serde_json::json!({
                "id": id,
                "kind": "fetch-all",
                "status": status,
                "headers": headers,
                "body": resp_body,
            });
            let _ = event_proxy.send_event(UserEvent::IpcResponse {
                payload: payload.to_string(),
            });
        }
        // 流式 fetch 路由
        "fetch-stream" => {
            let method = msg["method"].as_str().unwrap_or("GET").to_string();
            let path = msg["path"].as_str().unwrap_or("/").to_string();
            let query = msg["query"].as_str().unwrap_or("").to_string();
            let body = msg["body"].as_str().unwrap_or("").to_string();
            let (status, headers, frames): (u16, Value, Box<dyn Iterator<Item = String> + Send>) =
                match path.as_str() {
                    "/api/test_receive_stream" => {
                        let body = serde_json::json!({
                            "method": method, "path": path, "query": query, "body": body
                        })
                        .to_string();
                        let chars: Vec<String> = body.chars().map(|c| c.to_string()).collect();
                        let frames = chars.into_iter().map(|c| {
                            std::thread::sleep(Duration::from_millis(300));
                            let mut s = String::new();
                            for line in c.split('\n') {
                                s.push_str("data: ");
                                s.push_str(line);
                                s.push('\n');
                            }
                            s.push('\n');
                            s
                        });
                        (
                            200,
                            serde_json::json!({"Content-Type": "text/event-stream"}),
                            Box::new(frames),
                        )
                    }
                    _ => (
                        404,
                        serde_json::json!({"Content-Type": "text/plain"}),
                        Box::new(std::iter::once(format!("ipc: no route for {}", path))),
                    ),
                };
            let task = tasks.start(id);
            let proxy = event_proxy.clone();
            let worker = std::thread::Builder::new().spawn(move || {
                let send = |payload: String| {
                    proxy
                        .send_event(UserEvent::IpcResponse { payload: payload })
                        .is_ok()
                };
                if task.cancelled()
                    || !send(
                        serde_json::json!({
                            "id": id,
                            "kind": "fetch-stream-respond",
                            "headers": headers,
                            "status": status
                        })
                        .to_string(),
                    )
                {
                    return;
                }
                for frame in frames {
                    if task.cancelled() {
                        return;
                    }
                    if !send(
                        serde_json::json!({
                            "id": id,
                            "kind": "fetch-stream-chunk",
                            "lit": frame,
                        })
                        .to_string(),
                    ) {
                        return;
                    }
                }
                if !task.cancelled() {
                    send(serde_json::json!({"id": id, "kind": "fetch-stream-end"}).to_string());
                }
            });
            if worker.is_err() {
                for reply in [
                    serde_json::json!({"id": id, "kind": "fetch-stream-respond", "status": 503}),
                    serde_json::json!({"id": id, "kind": "fetch-stream-end"}),
                ] {
                    let _ = event_proxy.send_event(UserEvent::IpcResponse {
                        payload: reply.to_string(),
                    });
                }
            }
        }
        _ => {}
    }
}
fn build_window(
    event_loop: &EventLoopWindowTarget<UserEvent>,
) -> Result<Window, Box<dyn std::error::Error>> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let window = WindowBuilder::new()
        .with_inner_size(tao::dpi::LogicalSize::new(1280.0, 720.0))
        .with_title(PACKAGE_NAME)
        .with_window_icon(if let Ok(img) = image::load_from_memory(WINDOW_ICON) {
            let rgba = img
                .resize(64, 64, image::imageops::FilterType::Nearest)
                .to_rgba8();
            tao::window::Icon::from_rgba(rgba.into_raw(), 64, 64).ok()
        } else {
            None
        })
        .build(&event_loop)?;
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let window = WindowBuilder::new()
        .with_title(PACKAGE_NAME)
        .build(&event_loop)?;
    Ok(window)
}
fn build_webview(
    window: &Window,
    event_proxy: EventLoopProxy<UserEvent>,
) -> Result<WebView, Box<dyn std::error::Error>> {
    let tasks = Streams::default();
    let builder = WebViewBuilder::new()
        .with_background_color((0, 0, 0, 255))
        .with_url("renrs://localhost/")
        // Set the marker in each document, not in a transient about:blank
        // context while the first navigation is still in progress.
        .with_initialization_script(concat!(
            "window.__REN_RS_BACKEND__ = true;\n",
            include_str!("../utils/ipc.js")
        ))
        .with_ipc_handler(move |request| {
            handle_ipc(event_proxy.clone(), tasks.clone(), request.body());
        })
        .with_custom_protocol("renrs".to_string(), |_, request| {
            let path = request.uri().path().to_string();
            // let body = String::from_utf8(request.body().clone()).unwrap();
            match path.as_str() {
                "/" => {
                    return Response::builder()
                        .status(200)
                        .header("Content-Type", "text/html")
                        .body(INDEX_HTML.as_bytes().into())
                        .unwrap();
                }
                "/icon.png" => {
                    return Response::builder()
                        .status(200)
                        .header("Content-Type", "image/png")
                        .body(WINDOW_ICON.into())
                        .unwrap();
                }
                "/index.css" => {
                    return Response::builder()
                        .status(200)
                        .header("Content-Type", "text/css")
                        .body(INDEX_CSS.as_bytes().into())
                        .unwrap();
                }
                "/index.js" => {
                    return Response::builder()
                        .status(200)
                        .header("Content-Type", "text/javascript")
                        .body(INDEX_JS.as_bytes().into())
                        .unwrap();
                }
                "/util.js" => {
                    return Response::builder()
                        .status(200)
                        .header("Content-Type", "text/javascript")
                        .body(UTIL_JS.as_bytes().into())
                        .unwrap();
                }
                "/backend.js" => {
                    return Response::builder()
                        .status(200)
                        .header("Content-Type", "text/javascript")
                        .body(BACKEND_JS.as_bytes().into())
                        .unwrap();
                }
                _ => {
                    return Response::builder()
                        .status(404)
                        .header("Content-Type", "text/html")
                        .body(HTML_404.as_bytes().into())
                        .unwrap();
                }
            }
        });
    #[cfg(any(
        target_os = "windows",
        target_os = "macos",
        target_os = "ios",
        target_os = "android"
    ))]
    let webview = builder.build(&window)?;
    #[cfg(not(any(
        target_os = "windows",
        target_os = "macos",
        target_os = "ios",
        target_os = "android"
    )))]
    let webview = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        let vbox = window
            .default_vbox()
            .ok_or("Missing GTK window container")?;
        builder.build_gtk(vbox)?
    };
    Ok(webview)
}
