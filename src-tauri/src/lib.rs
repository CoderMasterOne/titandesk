use std::io::{Read, Write};
use std::net::{TcpListener, UdpSocket};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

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

fn start_remote_server(app: tauri::AppHandle) {
    thread::spawn(move || {
        let listener = match TcpListener::bind(("0.0.0.0", REMOTE_PORT)) {
            Ok(listener) => listener,
            Err(error) => {
                eprintln!("Remote control server failed to bind port {}: {}", REMOTE_PORT, error);
                return;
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
fn get_remote_qr() -> Result<String, String> {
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
fn get_local_ip() -> String {
    match UdpSocket::bind("0.0.0.0:0") {
        Ok(socket) => match socket.connect("8.8.8.8:80") {
            Ok(_) => socket
                .local_addr()
                .map(|address| address.ip().to_string())
                .unwrap_or_else(|_| "127.0.0.1".to_string()),
            Err(_) => "127.0.0.1".to_string(),
        },
        Err(_) => "127.0.0.1".to_string(),
    }
}

#[derive(Default)]
struct PlayerState(Mutex<Option<std::process::Child>>);

#[tauri::command]
fn get_game_icon(path: String) -> Result<String, String> {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in path.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    let output = std::env::temp_dir().join(format!("titandesk-icon-{:016x}.png", hash));

    if std::fs::metadata(&output).map(|meta| meta.len() > 0).unwrap_or(false) {
        return Ok(output.to_string_lossy().to_string());
    }

    #[cfg(windows)]
    {
        let escaped_path = path.replace('\'', "''");
        let escaped_output = output.to_string_lossy().replace('\'', "''");
        let script = format!(
            "Add-Type -AssemblyName System.Drawing; $i=[System.Drawing.Icon]::ExtractAssociatedIcon('{}'); if($i){{$i.ToBitmap().Save('{}',[System.Drawing.Imaging.ImageFormat]::Png)}} else {{exit 1}}",
            escaped_path, escaped_output
        );
        let powershell = std::path::Path::new(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe");
        let mut command = if powershell.exists() {
            std::process::Command::new(powershell)
        } else {
            std::process::Command::new("powershell")
        };
        let status = command
            .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &script])
            .status()
            .map_err(|error| error.to_string())?;
        if status.success() && output.exists() {
            return Ok(output.to_string_lossy().to_string());
        }
        return Err("Failed to extract the program icon".to_string());
    }

    #[cfg(not(windows))]
    {
        let _ = path;
        Err("Icon extraction is not supported on this platform".to_string())
    }
}

#[cfg(windows)]
fn windows_long_path(path: &str) -> String {
    let normalized = path.replace('/', "\\");
    if normalized.starts_with("\\\\?\\") {
        normalized
    } else if normalized.starts_with("\\\\") {
        format!("\\\\?\\UNC{}", &normalized[2..])
    } else {
        format!("\\\\?\\{}", normalized)
    }
}

#[tauri::command]
fn open_with_player(
    path: String,
    player: String,
    seek: String,
    state: tauri::State<'_, PlayerState>,
) -> Result<(), String> {
    #[cfg(windows)]
    let normalized_path = path.replace('/', "\\");
    #[cfg(windows)]
    let check_path = windows_long_path(&normalized_path);
    #[cfg(not(windows))]
    let normalized_path = path.clone();
    #[cfg(not(windows))]
    let check_path = path.clone();

    if !std::path::Path::new(&check_path).exists() {
        return Err(format!("File not found: {}", normalized_path));
    }
    let mut args = vec![normalized_path, "/new".to_string(), "/fullscreen".to_string()];
    if !seek.is_empty() {
        args.push(format!("/seek={}", seek));
    }
    let child = std::process::Command::new(player)
        .args(args)
        .spawn()
        .map_err(|error| error.to_string())?;
    *state.0.lock().map_err(|error| error.to_string())? = Some(child);
    Ok(())
}

#[tauri::command]
fn send_player_command(player: String, command: String) -> Result<(), String> {
    std::process::Command::new(player)
        .arg(command)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn launch_game(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &path])
            .spawn()
            .map(|_| ())
            .map_err(|error| error.to_string())
    }
    #[cfg(not(windows))]
    {
        std::process::Command::new(path)
            .spawn()
            .map(|_| ())
            .map_err(|error| error.to_string())
    }
}

#[tauri::command]
fn close_player(state: tauri::State<'_, PlayerState>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|error| error.to_string())?;
    if let Some(child) = guard.as_mut() {
        let _ = child.kill();
        let _ = child.wait();
    }
    *guard = None;
    Ok(())
}

#[tauri::command]
fn is_player_running(state: tauri::State<'_, PlayerState>) -> bool {
    let mut guard = match state.0.lock() {
        Ok(guard) => guard,
        Err(_) => return false,
    };
    match guard.as_mut() {
        Some(child) => match child.try_wait() {
            Ok(Some(_)) => {
                *guard = None;
                false
            }
            Ok(None) => true,
            Err(_) => {
                *guard = None;
                false
            }
        },
        None => false,
    }
}

fn player_control_window(app: &tauri::AppHandle) -> Result<tauri::WebviewWindow, String> {
    app.get_webview_window("player-control")
        .ok_or_else(|| "Player control window not found".to_string())
}

#[tauri::command]
fn show_player_control(app: tauri::AppHandle) -> Result<(), String> {
    let window = player_control_window(&app)?;
    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
fn hide_player_control(app: tauri::AppHandle) -> Result<(), String> {
    player_control_window(&app)?
        .hide()
        .map_err(|error| error.to_string())
}

#[cfg(windows)]
#[link(name = "user32")]
unsafe extern "system" {
    fn mouse_event(flags: u32, dx: u32, dy: u32, data: u32, extra_info: usize);
    fn GetForegroundWindow() -> *mut std::ffi::c_void;
    fn GetWindowThreadProcessId(hwnd: *mut std::ffi::c_void, process_id: *mut u32) -> u32;
}

#[cfg(windows)]
const MOUSEEVENTF_MOVE: u32 = 0x0001;
#[cfg(windows)]
const MOUSEEVENTF_LEFTDOWN: u32 = 0x0002;
#[cfg(windows)]
const MOUSEEVENTF_LEFTUP: u32 = 0x0004;
#[cfg(windows)]
const MOUSEEVENTF_RIGHTDOWN: u32 = 0x0008;
#[cfg(windows)]
const MOUSEEVENTF_RIGHTUP: u32 = 0x0010;
#[cfg(windows)]
const MOUSEEVENTF_WHEEL: u32 = 0x0800;

#[cfg(windows)]
fn send_mouse_event(flags: u32, dx: i32, dy: i32, data: i32) {
    // Signed values travel through mouse_event's DWORD parameters as two's-complement bit patterns.
    unsafe {
        mouse_event(flags, dx as u32, dy as u32, data as u32, 0);
    }
}

#[cfg(windows)]
fn mouse_left_click() {
    send_mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0);
    send_mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0);
}

#[cfg(windows)]
fn mouse_right_click() {
    send_mouse_event(MOUSEEVENTF_RIGHTDOWN, 0, 0, 0);
    send_mouse_event(MOUSEEVENTF_RIGHTUP, 0, 0, 0);
}

#[cfg(windows)]
fn is_foreground_window_owned_by(pid: u32) -> bool {
    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd.is_null() {
            return false;
        }
        let mut owner = 0u32;
        GetWindowThreadProcessId(hwnd, &mut owner);
        owner == pid
    }
}

#[cfg(windows)]
#[repr(C)]
#[derive(Default)]
struct XInputGamepad {
    w_buttons: u16,
    b_left_trigger: u8,
    b_right_trigger: u8,
    s_thumb_lx: i16,
    s_thumb_ly: i16,
    s_thumb_rx: i16,
    s_thumb_ry: i16,
}

#[cfg(windows)]
#[repr(C)]
#[derive(Default)]
struct XInputState {
    dw_packet_number: u32,
    gamepad: XInputGamepad,
}

#[cfg(windows)]
#[link(name = "kernel32")]
unsafe extern "system" {
    fn LoadLibraryA(lp_lib_file_name: *const i8) -> *mut std::ffi::c_void;
    fn GetProcAddress(h_module: *mut std::ffi::c_void, lp_proc_name: *const i8) -> *mut std::ffi::c_void;
}

#[cfg(windows)]
type XInputGetStateFn = unsafe extern "system" fn(u32, *mut XInputState) -> u32;
#[cfg(windows)]
type TimeBeginPeriodFn = unsafe extern "system" fn(u32) -> u32;

#[cfg(windows)]
fn enable_high_resolution_timer() {
    use std::sync::Once;
    static ENABLE: Once = Once::new();
    ENABLE.call_once(|| unsafe {
        let module = LoadLibraryA(b"winmm.dll\0".as_ptr() as *const i8);
        if module.is_null() {
            return;
        }
        let address = GetProcAddress(module, b"timeBeginPeriod\0".as_ptr() as *const i8);
        if !address.is_null() {
            let begin_period: TimeBeginPeriodFn = std::mem::transmute(address);
            begin_period(1);
        }
    });
}

#[cfg(windows)]
fn xinput_get_state() -> Option<XInputGetStateFn> {
    use std::sync::OnceLock;
    static XINPUT_GET_STATE: OnceLock<XInputGetStateFn> = OnceLock::new();
    if let Some(func) = XINPUT_GET_STATE.get() {
        return Some(*func);
    }
    unsafe {
        const LIBRARIES: [&[u8]; 2] = [b"xinput1_4.dll\0", b"xinput9_1_0.dll\0"];
        for library in LIBRARIES {
            let module = LoadLibraryA(library.as_ptr() as *const i8);
            if module.is_null() {
                continue;
            }
            let address = GetProcAddress(module, b"XInputGetState\0".as_ptr() as *const i8);
            if !address.is_null() {
                let func: XInputGetStateFn = std::mem::transmute(address);
                let _ = XINPUT_GET_STATE.set(func);
                return Some(func);
            }
        }
    }
    None
}

#[cfg(windows)]
fn move_cursor_by(dx: i32, dy: i32) {
    send_mouse_event(MOUSEEVENTF_MOVE, dx, dy, 0);
}

#[cfg(windows)]
fn normalize_stick(value: i32) -> f32 {
    const DEADZONE: i32 = 7849;
    const MAX: i32 = 32767;
    if value.abs() <= DEADZONE {
        return 0.0;
    }
    let sign = if value < 0 { -1.0 } else { 1.0 };
    (sign * (value.abs() - DEADZONE) as f32 / (MAX - DEADZONE) as f32).clamp(-1.0, 1.0)
}

#[cfg(windows)]
fn poll_gamepads(app: tauri::AppHandle) {
    const DPAD_UP: u16 = 0x0001;
    const DPAD_DOWN: u16 = 0x0002;
    const DPAD_LEFT: u16 = 0x0004;
    const DPAD_RIGHT: u16 = 0x0008;
    const BUTTON_A: u16 = 0x1000;
    const BUTTON_B: u16 = 0x2000;
    const MOUSE_SPEED: f32 = 1000.0;
    const WHEEL_SPEED: f32 = 500.0;
    const POLL_INTERVAL: Duration = Duration::from_millis(4);
    const MAX_FRAME_TIME: f32 = 0.05;
    const DPAD_KEYS: [(u16, &str); 4] = [
        (DPAD_UP, "ArrowUp"),
        (DPAD_DOWN, "ArrowDown"),
        (DPAD_LEFT, "ArrowLeft"),
        (DPAD_RIGHT, "ArrowRight"),
    ];

    enable_high_resolution_timer();

    let mut previous_buttons = 0u16;
    let mut accumulator_x = 0.0f32;
    let mut accumulator_y = 0.0f32;
    let mut accumulator_wheel = 0.0f32;
    let mut last_tick = Instant::now();

    loop {
        let now = Instant::now();
        let frame_time = now.duration_since(last_tick).as_secs_f32().min(MAX_FRAME_TIME);
        last_tick = now;

        let Some(get_state) = xinput_get_state() else {
            thread::sleep(Duration::from_millis(500));
            continue;
        };
        let mut state = XInputState::default();
        let result = unsafe { get_state(0, &mut state) };
        if result != 0 {
            previous_buttons = 0;
            accumulator_x = 0.0;
            accumulator_y = 0.0;
            accumulator_wheel = 0.0;
            thread::sleep(Duration::from_millis(100));
            continue;
        }

        let pad = state.gamepad;
        accumulator_x += normalize_stick(i32::from(pad.s_thumb_lx)) * MOUSE_SPEED * frame_time;
        accumulator_y += normalize_stick(-i32::from(pad.s_thumb_ly)) * MOUSE_SPEED * frame_time;
        let dx = accumulator_x.trunc() as i32;
        let dy = accumulator_y.trunc() as i32;
        if dx != 0 || dy != 0 {
            move_cursor_by(dx, dy);
            accumulator_x -= dx as f32;
            accumulator_y -= dy as f32;
        }

        accumulator_wheel += normalize_stick(i32::from(pad.s_thumb_ry)) * WHEEL_SPEED * frame_time;
        let wheel = accumulator_wheel.trunc() as i32;
        if wheel != 0 {
            send_mouse_event(MOUSEEVENTF_WHEEL, 0, 0, wheel);
            accumulator_wheel -= wheel as f32;
        }

        for (mask, key) in DPAD_KEYS {
            if pad.w_buttons & mask != 0 && previous_buttons & mask == 0 {
                let _ = app.emit("gamepad-key", key);
            }
        }
        if pad.w_buttons & BUTTON_A != 0 && previous_buttons & BUTTON_A == 0 {
            if is_foreground_window_owned_by(std::process::id()) {
                let _ = app.emit("gamepad-key", "Enter");
            } else {
                mouse_left_click();
            }
        }
        if pad.w_buttons & BUTTON_B != 0 && previous_buttons & BUTTON_B == 0 {
            mouse_right_click();
        }

        previous_buttons = pad.w_buttons;
        thread::sleep(POLL_INTERVAL);
    }
}

#[tauri::command]
fn move_mouse(dx: i32, dy: i32) -> Result<(), String> {
    #[cfg(windows)]
    {
        move_cursor_by(dx, dy);
    }
    #[cfg(not(windows))]
    {
        let _ = (dx, dy);
    }
    Ok(())
}

#[tauri::command]
fn gamepad_left_click() -> Result<(), String> {
    #[cfg(windows)]
    mouse_left_click();
    Ok(())
}

#[tauri::command]
fn gamepad_right_click() -> Result<(), String> {
    #[cfg(windows)]
    mouse_right_click();
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(PlayerState::default())
        .setup(|app| {
            start_remote_server(app.handle().clone());
            #[cfg(windows)]
            {
                let handle = app.handle().clone();
                thread::spawn(move || poll_gamepads(handle));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_with_player,
            send_player_command,
            launch_game,
            get_game_icon,
            close_player,
            is_player_running,
            show_player_control,
            hide_player_control,
            get_local_ip,
            get_remote_qr,
            move_mouse,
            gamepad_left_click,
            gamepad_right_click
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
