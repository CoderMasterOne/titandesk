use std::sync::Mutex;
use tauri::Manager;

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

    if output.exists() {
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
        let status = std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &script])
            .status()
            .map_err(|error| error.to_string())?;
        if status.success() && output.exists() {
            return Ok(output.to_string_lossy().to_string());
        }
        return Err("无法提取程序图标".to_string());
    }

    #[cfg(not(windows))]
    {
        let _ = path;
        Err("当前平台不支持提取程序图标".to_string())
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
        return Err(format!("文件不存在：{}", normalized_path));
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

#[tauri::command]
fn show_player_control(app: tauri::AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("player-control")
        .ok_or_else(|| "找不到控制窗口".to_string())?;
    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
fn hide_player_control(app: tauri::AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("player-control")
        .ok_or_else(|| "找不到控制窗口".to_string())?;
    window.hide().map_err(|error| error.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(PlayerState::default())
        .invoke_handler(tauri::generate_handler![
            open_with_player,
            send_player_command,
            launch_game,
            get_game_icon,
            close_player,
            is_player_running,
            show_player_control,
            hide_player_control
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
