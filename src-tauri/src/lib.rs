use std::sync::Mutex;
use tauri::Manager;

#[cfg(windows)]
mod gamepad;
mod remote;

#[derive(Default)]
struct PlayerState(Mutex<Option<std::process::Child>>);

#[cfg(windows)]
fn icon_cache_paths(path: &str) -> (std::path::PathBuf, std::path::PathBuf) {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in path.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    let temp = std::env::temp_dir();
    (
        temp.join(format!("titandesk-icon-v2-{:016x}.png", hash)),
        temp.join(format!("titandesk-icon-v2-{:016x}.fail", hash)),
    )
}

#[cfg(windows)]
const ICON_FAIL_RETRY_SECS: u64 = 24 * 60 * 60;

#[cfg(windows)]
fn fail_marker_is_fresh(fail: &std::path::Path) -> bool {
    let Ok(modified) = std::fs::metadata(fail).and_then(|meta| meta.modified()) else {
        return false;
    };
    let Ok(elapsed) = std::time::SystemTime::now().duration_since(modified) else {
        return false;
    };
    elapsed.as_secs() < ICON_FAIL_RETRY_SECS
}

#[cfg(windows)]
fn extract_game_icons_blocking(paths: Vec<String>) -> std::collections::HashMap<String, String> {
    use std::collections::HashMap;

    let mut result = HashMap::new();
    let mut pending: Vec<(String, std::path::PathBuf)> = Vec::new();

    for path in paths {
        let (output, fail) = icon_cache_paths(&path);
        if std::fs::metadata(&output).map(|meta| meta.len() > 0).unwrap_or(false) {
            result.insert(path, output.to_string_lossy().to_string());
        } else if fail_marker_is_fresh(&fail) {
            continue;
        } else {
            let _ = std::fs::remove_file(&fail);
            pending.push((path, output));
        }
    }

    if pending.is_empty() {
        return result;
    }

    let mut script = String::from(
        "Add-Type -AssemblyName System.Drawing; \
         $code = @'\n\
         using System;\n\
         using System.Runtime.InteropServices;\n\
         public static class TitanIcon {\n\
           [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)]\n\
           public static extern uint PrivateExtractIcons(string file, int index, int cx, int cy, IntPtr[] icons, uint[] ids, uint count, uint flags);\n\
         }\n\
         '@\n\
         Add-Type -TypeDefinition $code; \
         function Resolve-TitanIcon($path) { \
           $result = @{ path = $path; index = 0 }; \
           if ([System.IO.Path]::GetExtension($path).ToLowerInvariant() -ne '.lnk') { return $result } \
           try { \
             $shell = New-Object -ComObject WScript.Shell; \
             $shortcut = $shell.CreateShortcut($path); \
             $loc = $shortcut.IconLocation; \
             if ($loc) { \
               $parts = $loc.Split(','); \
               $iconPath = $parts[0].Trim().Trim('\"'); \
               $idx = 0; \
               if ($parts.Length -gt 1) { [void][int]::TryParse($parts[1].Trim(), [ref]$idx) }; \
               if ($iconPath -and (Test-Path -LiteralPath $iconPath)) { return @{ path = $iconPath; index = $idx } } \
             } \
             $target = $shortcut.TargetPath; \
             if ($target -and (Test-Path -LiteralPath $target)) { return @{ path = $target; index = 0 } } \
           } catch {}; \
           return $result \
         }; ",
    );
    for (path, output) in &pending {
        let escaped_path = path.replace('\'', "''");
        let escaped_output = output.to_string_lossy().replace('\'', "''");
        script.push_str(&format!(
            "try {{ \
               $src = Resolve-TitanIcon '{path}'; \
               $icons = New-Object IntPtr[] 1; \
               $ids = New-Object uint32[] 1; \
               $n = [TitanIcon]::PrivateExtractIcons($src.path, [int]$src.index, 256, 256, $icons, $ids, 1, 0); \
               if ($n -gt 0 -and $icons[0] -ne [IntPtr]::Zero) {{ \
                 $ico = [System.Drawing.Icon]::FromHandle($icons[0]); \
                 $bmp = $ico.ToBitmap(); \
                 $bmp.Save('{output}', [System.Drawing.Imaging.ImageFormat]::Png); \
                 $bmp.Dispose(); $ico.Dispose() \
               }} else {{ \
                 $i = [System.Drawing.Icon]::ExtractAssociatedIcon($src.path); \
                 if ($i) {{ $i.ToBitmap().Save('{output}', [System.Drawing.Imaging.ImageFormat]::Png); $i.Dispose() }} \
               }} \
             }} catch {{}}; ",
            path = escaped_path,
            output = escaped_output
        ));
    }

    let powershell = std::path::Path::new(r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe");
    let mut command = if powershell.exists() {
        std::process::Command::new(powershell)
    } else {
        std::process::Command::new("powershell")
    };
    let _ = command
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &script])
        .status();

    for (path, output) in pending {
        let (_, fail) = icon_cache_paths(&path);
        if std::fs::metadata(&output).map(|meta| meta.len() > 0).unwrap_or(false) {
            result.insert(path, output.to_string_lossy().to_string());
        } else {
            let _ = std::fs::write(fail, b"1");
        }
    }

    result
}

#[tauri::command]
async fn get_game_icons(paths: Vec<String>) -> Result<std::collections::HashMap<String, String>, String> {
    #[cfg(windows)]
    {
        Ok(tauri::async_runtime::spawn_blocking(move || extract_game_icons_blocking(paths))
            .await
            .map_err(|error| error.to_string())?)
    }
    #[cfg(not(windows))]
    {
        let _ = paths;
        Ok(std::collections::HashMap::new())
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
    let child = std::process::Command::new(player)
        .args([normalized_path.as_str(), "/new", "/fullscreen"])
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(PlayerState::default())
        .setup(|app| {
            remote::start_remote_server(app.handle().clone());
            #[cfg(windows)]
            {
                let handle = app.handle().clone();
                std::thread::spawn(move || gamepad::poll_gamepads(handle));
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_with_player,
            send_player_command,
            launch_game,
            get_game_icons,
            close_player,
            is_player_running,
            show_player_control,
            hide_player_control,
            remote::get_local_ip,
            remote::get_remote_qr
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}