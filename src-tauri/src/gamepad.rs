use std::thread;
use std::time::{Duration, Instant};
use tauri::Emitter;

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
pub fn poll_gamepads(app: tauri::AppHandle) {
    const DPAD_UP: u16 = 0x0001;
    const DPAD_DOWN: u16 = 0x0002;
    const DPAD_LEFT: u16 = 0x0004;
    const DPAD_RIGHT: u16 = 0x0008;
    const BUTTON_A: u16 = 0x1000;
    const BUTTON_B: u16 = 0x2000;
    const MOUSE_SPEED: f32 = 1000.0;
    const WHEEL_SPEED: f32 = 500.0;
    const ACTIVE_POLL_INTERVAL: Duration = Duration::from_millis(4);
    const IDLE_POLL_INTERVAL: Duration = Duration::from_millis(16);
    const MAX_FRAME_TIME: f32 = 0.05;
    const DPAD_KEYS: [(u16, &str); 4] = [
        (DPAD_UP, "ArrowUp"),
        (DPAD_DOWN, "ArrowDown"),
        (DPAD_LEFT, "ArrowLeft"),
        (DPAD_RIGHT, "ArrowRight"),
    ];

    let mut high_resolution_timer_ready = false;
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

        // Only raise the system timer resolution once a controller is actually
        // connected, so users without a gamepad keep the default timer behavior.
        if !high_resolution_timer_ready {
            enable_high_resolution_timer();
            high_resolution_timer_ready = true;
        }

        let pad = state.gamepad;
        let stick_x = normalize_stick(i32::from(pad.s_thumb_lx));
        let stick_y = normalize_stick(-i32::from(pad.s_thumb_ly));
        let stick_r_y = normalize_stick(i32::from(pad.s_thumb_ry));
        accumulator_x += stick_x * MOUSE_SPEED * frame_time;
        accumulator_y += stick_y * MOUSE_SPEED * frame_time;
        let dx = accumulator_x.trunc() as i32;
        let dy = accumulator_y.trunc() as i32;
        if dx != 0 || dy != 0 {
            move_cursor_by(dx, dy);
            accumulator_x -= dx as f32;
            accumulator_y -= dy as f32;
        }

        accumulator_wheel += stick_r_y * WHEEL_SPEED * frame_time;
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

        let busy = pad.w_buttons != 0
            || previous_buttons != 0
            || stick_x != 0.0
            || stick_y != 0.0
            || stick_r_y != 0.0;
        previous_buttons = pad.w_buttons;
        // Poll at full rate while the player is moving/pressing, and back off
        // to one frame when the controller sits idle.
        thread::sleep(if busy { ACTIVE_POLL_INTERVAL } else { IDLE_POLL_INTERVAL });
    }
}