use std::io::{Read, Write};
use std::net::{TcpListener, UdpSocket};
use std::thread;
use std::time::Duration;
use tauri::Emitter;

const REMOTE_HTML: &str = include_str!("../../remote.html");
const REMOTE_PORT: u16 = 8765;

fn write_http(stream: &mut std::net::TcpStream, status: &str, content_type: &str, body: &[u8]) {
    let header = format!(
        "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
        status,
        content_type,
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

pub fn start_remote_server(app: tauri::AppHandle) {
    thread::spawn(move || {
        let listener = loop {
            match TcpListener::bind(("0.0.0.0", REMOTE_PORT)) {
                Ok(listener) => break listener,
                Err(error) => {
                    eprintln!("Remote control server failed to bind port {}: {}", REMOTE_PORT, error);
                    thread::sleep(Duration::from_secs(2));
                }
            }
        };

        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut buffer = [0u8; 4096];
            let read = stream.read(&mut buffer).unwrap_or(0);
            if read == 0 {
                continue;
            }
            let request = String::from_utf8_lossy(&buffer[..read]);
            let request_line = request.lines().next().unwrap_or("");
            if let Some(encoded) = request_line.strip_prefix("GET /key/") {
                let key = encoded.split_whitespace().next().unwrap_or("");
                let _ = app.emit("remote-key", key.to_string());
                write_http(&mut stream, "200 OK", "application/json", b"{\"ok\":true}");
            } else if request_line.starts_with("GET /") {
                write_http(
                    &mut stream,
                    "200 OK",
                    "text/html; charset=utf-8",
                    REMOTE_HTML.as_bytes(),
                );
            } else {
                write_http(&mut stream, "404 Not Found", "text/plain; charset=utf-8", b"Not Found");
            }
        }
    });
}

#[tauri::command]
pub fn get_remote_qr() -> Result<String, String> {
    use qrcode::types::Color;
    use qrcode::QrCode;
    use std::fmt::Write as _;

    let ip = get_local_ip();
    let host = if ip.contains(':') {
        format!("[{}]", ip)
    } else {
        ip
    };
    let url = format!("http://{}:{}", host, REMOTE_PORT);
    let code = QrCode::new(url.as_bytes()).map_err(|error| error.to_string())?;
    let width = code.width();
    let mut svg = format!(
        "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 {w} {w}' shape-rendering='crispEdges'><rect width='100%' height='100%' fill='#ffffff'/>",
        w = width
    );
    for y in 0..width {
        for x in 0..width {
            if code[(x, y)] == Color::Dark {
                let _ = write!(svg, "<rect x='{}' y='{}' width='1' height='1' fill='#000000'/>", x, y);
            }
        }
    }
    svg.push_str("</svg>");
    Ok(svg)
}

#[tauri::command]
pub fn get_local_ip() -> String {
    const FALLBACK: &str = "127.0.0.1";
    let Ok(socket) = UdpSocket::bind("0.0.0.0:0") else {
        return FALLBACK.to_string();
    };
    if socket.connect("8.8.8.8:80").is_err() {
        return FALLBACK.to_string();
    }
    socket
        .local_addr()
        .map(|address| address.ip().to_string())
        .unwrap_or_else(|_| FALLBACK.to_string())
}

