use super::{MAX_STREAM_BYTES, asset, package};
use axum::{
    Extension, Router,
    extract::DefaultBodyLimit,
    http::{StatusCode, Uri, header},
    response::{IntoResponse, Response, Sse, sse::Event},
    routing::{get, post, put},
};
use futures_util::{Stream, StreamExt, stream};
use std::{convert::Infallible, io};
use tokio::sync::watch;

async fn static_file(uri: Uri) -> impl IntoResponse {
    let (status, mime, bytes) = asset(uri.path());
    (
        StatusCode::from_u16(status).expect("fixed static status"),
        [(header::CONTENT_TYPE, mime)],
        bytes,
    )
}

async fn exit(Extension(shutdown): Extension<watch::Sender<()>>) -> StatusCode {
    let _ = shutdown.send(());
    StatusCode::OK
}

async fn init_backend(name: Result<String, axum::extract::rejection::StringRejection>) -> Response {
    let (status, result) = match name
        .map_err(|_| package::invalid_name())
        .and_then(package::Inspection::begin)
    {
        Ok(job) => tokio::task::spawn_blocking(move || job.run())
            .await
            .unwrap_or_else(|_| package::unavailable()),
        Err(reply) => reply,
    };
    (
        StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
        axum::Json(result),
    )
        .into_response()
}

async fn test_receive_stream(
    Extension(mut shutdown): Extension<watch::Receiver<()>>,
    body: String,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let stream = stream::iter(body.chars().collect::<Vec<_>>())
        .then(|c| async move {
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            Ok::<_, Infallible>(Event::default().data(c.to_string()))
        })
        // Axum waits for open responses on shutdown. Stop pending streams too.
        .take_until(async move {
            let _ = shutdown.changed().await;
        });
    Sse::new(stream)
}

pub fn run() -> io::Result<()> {
    // Only the package reader is blocking. Offload that single job above,
    // rather than starting a pool sized to every CPU for a loopback UI.
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    rt.block_on(async {
        let (stop, mut shutdown) = watch::channel(());
        let app = Router::new()
            .route("/api/exit", put(exit))
            .route(
                "/api/unlock_achievement",
                get(async || StatusCode::NOT_IMPLEMENTED),
            )
            .route(
                "/api/init_backend",
                post(init_backend).layer(DefaultBodyLimit::max(crate::utils::path::MAX_NAME_BYTES)),
            )
            .route(
                "/api/test_receive_stream",
                post(test_receive_stream).layer(DefaultBodyLimit::max(MAX_STREAM_BYTES)),
            )
            .fallback(get(static_file))
            .layer(Extension(stop))
            .layer(Extension(shutdown.clone()));
        let addr = "127.0.0.1:8899";
        let listener = tokio::net::TcpListener::bind(addr).await.map_err(|err| {
            io::Error::new(
                err.kind(),
                format!("无法启动工作台（{addr}），请检查是否已启动或端口被占用：{err}"),
            )
        })?;
        let url = "http://127.0.0.1:8899";
        log::info!("Browser backend listening at {}", url);
        if std::env::var_os("RENRS_NO_OPEN").is_none() {
            if let Err(err) = std::thread::Builder::new().spawn(move || {
                if let Err(e) = webbrowser::open(url) {
                    log::warn!("Could not open a browser ({e}); open {url} manually");
                }
            }) {
                log::warn!("Could not start a browser worker ({err}); open {url} manually");
            }
        }
        axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                let _ = shutdown.changed().await;
            })
            .await
    })
}
