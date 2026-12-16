use super::*;
use axum::{
    Extension, Router,
    http::{StatusCode, header},
    response::{
        Html, IntoResponse, Response, Sse,
        sse::{Event, KeepAlive},
    },
    routing::{get, post, put},
};
use futures_util::{Stream, StreamExt, stream};
use std::{convert::Infallible, sync::Arc};
use tokio::sync::Notify;

async fn exit(Extension(shutdown): Extension<Arc<Notify>>) -> StatusCode {
    shutdown.notify_one();
    StatusCode::OK
}
async fn unlock_achievement() -> StatusCode {
    return StatusCode::OK;
}
async fn init_backend(name: String) -> Response {
    fn init_error_response(err: impl std::fmt::Debug) -> Response {
        (
            StatusCode::BAD_REQUEST,
            [(header::CONTENT_TYPE, "application/json")],
            serde_json::json!({
                "id": 1000,
                "status": 400,
                "headers": "text/plain",
                "body": format!("Lifecycle run failed in init backend! the error is: {:?}", err),
            })
            .to_string(),
        )
            .into_response()
    }
    if ENC_RRS_HASHMAP.get().is_some() {
        return (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "application/json")],
            serde_json::json!({
                "id": 1010,
                "status": 200,
                "headers": "text/plain",
                "body": "Lifecycle run success to init backend",
            })
            .to_string(),
        )
            .into_response();
    }
    let file = match crate::utils::path::get_enc_rrs_file(&name) {
        Ok(f) => f,
        Err(e) => return init_error_response(e),
    };
    let key = match crate::crypt::decrypt_aes_key(crate::utils::constant::AES_KEY) {
        Ok(k) => k,
        Err(e) => return init_error_response(e),
    };
    let dec = match crate::crypt::decrypt_to_memory(&key, file) {
        Ok(d) => d,
        Err(e) => return init_error_response(e),
    };
    // A second concurrent initialization may have completed while this one was reading.
    let _ = ENC_RRS_HASHMAP.set(dec);
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "application/json")],
        serde_json::json!({
            "id": 1010,
            "status": 200,
            "headers": "text/plain",
            "body": "Lifecycle run success to init backend",
        })
        .to_string(),
    )
        .into_response()
}
async fn test_receive_stream(body: String) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let stream = stream::iter(body.chars().collect::<Vec<char>>()).then(|c| async move {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        Ok::<_, Infallible>(Event::default().data(c.to_string()))
    });
    Sse::new(stream).keep_alive(KeepAlive::default())
}
pub fn run() {
    let rt = tokio::runtime::Runtime::new().unwrap();
    rt.block_on(async {
        let shutdown = Arc::new(Notify::new());
        let app = Router::new()
            .route(
                "/",
                get(async || -> Html<&'static str> { Html(INDEX_HTML) }),
            )
            .route(
                "/icon.png",
                get(async || {
                    (
                        StatusCode::OK,
                        [(header::CONTENT_TYPE, "image/png")],
                        WINDOW_ICON,
                    )
                }),
            )
            .route(
                "/index.css",
                get(async || {
                    (
                        StatusCode::OK,
                        [(header::CONTENT_TYPE, "text/css")],
                        INDEX_CSS,
                    )
                }),
            )
            .route(
                "/index.js",
                get(async || {
                    (
                        StatusCode::OK,
                        [(header::CONTENT_TYPE, "text/javascript")],
                        INDEX_JS,
                    )
                }),
            )
            .route(
                "/util.js",
                get(async || {
                    (
                        StatusCode::OK,
                        [(header::CONTENT_TYPE, "text/javascript")],
                        UTIL_JS,
                    )
                }),
            )
            .route(
                "/backend.js",
                get(async || {
                    (
                        StatusCode::OK,
                        [(header::CONTENT_TYPE, "text/javascript")],
                        BACKEND_JS,
                    )
                }),
            )
            .route("/api/exit", put(exit))
            .route("/api/unlock_achievement", get(unlock_achievement))
            .route("/api/init_backend", post(init_backend))
            .route("/api/test_receive_stream", post(test_receive_stream))
            .fallback(get(async || {
                (
                    StatusCode::NOT_FOUND,
                    [(header::CONTENT_TYPE, "text/html")],
                    HTML_404,
                )
            }))
            .layer(Extension(shutdown.clone()));
        let addr = "127.0.0.1:8899";
        let listener = tokio::net::TcpListener::bind(addr)
            .await
            .expect("Failed to bind port 8899");
        let url = "http://127.0.0.1:8899";
        log::info!("Browser backend listening at {}", url);
        if std::env::var_os("RENRS_NO_OPEN").is_none() {
            std::thread::spawn(move || {
                if let Err(e) = webbrowser::open(url) {
                    log::warn!("Could not open a browser ({e}); open {url} manually");
                }
            });
        }
        if let Err(e) = axum::serve(listener, app)
            .with_graceful_shutdown(async move { shutdown.notified().await })
            .await
        {
            log::error!("Server error: {}", e);
        }
    });
}
