//! 密钥存储：聊天 API Key、TTS Key、ASR Key 的加密落盘。
//! Windows 走 DPAPI，macOS 走 Keychain，Linux 走 Secret Service（失败退 600 文件）。

use tauri::{AppHandle, Manager};
#[cfg(unix)]
use crate::{hidden_command, log_line};
#[cfg(target_os = "linux")]
use std::io::Write;

/// 用 Windows DPAPI 加密数据（绑定当前用户，无需额外密钥）。
#[cfg(windows)]
fn dpapi_protect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows::Win32::Foundation::LocalFree;
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN,
    };
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    unsafe {
        CryptProtectData(
            &in_blob,
            windows::core::PCWSTR::null(),
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| format!("加密失败: {e}"))?;
        let v = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize).to_vec();
        LocalFree(windows::Win32::Foundation::HLOCAL(out_blob.pbData as *mut core::ffi::c_void));
        Ok(v)
    }
}

/// 用 Windows DPAPI 解密数据。
#[cfg(windows)]
fn dpapi_unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows::Win32::Foundation::LocalFree;
    use windows::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN,
    };
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    unsafe {
        CryptUnprotectData(
            &in_blob,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| format!("解密失败: {e}"))?;
        let v = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize).to_vec();
        LocalFree(windows::Win32::Foundation::HLOCAL(out_blob.pbData as *mut core::ffi::c_void));
        Ok(v)
    }
}

#[cfg(windows)]
fn api_key_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("api_key.bin"))
}

/// 语音 Key 的槽位：火山和阿里云是两家账号，各自的 Key 必须分开存。
///
/// 以前只有一个 tts_key.bin：用户在面板里切到百炼，那一格立刻显示「已配置」——
/// 因为读到的其实是火山的 Key；反过来填了百炼的 Key 又会把火山的冲掉。
fn tts_key_slot(provider: &str) -> &'static str {
    if provider.trim() == "aliyun" { "aliyun" } else { "volc" }
}

#[cfg(windows)]
fn tts_key_path(app: &AppHandle, provider: &str) -> Result<std::path::PathBuf, String> {
    // 老用户只存过 tts_key.bin（火山），所以 volc 槽继续用它，不迁移也不丢
    let name = if tts_key_slot(provider) == "aliyun" { "tts_key_aliyun.bin" } else { "tts_key.bin" };
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join(name))
}

#[cfg(windows)]
#[tauri::command]
pub fn set_tts_key(app: AppHandle, api_key: String, provider: Option<String>) -> Result<(), String> {
    let path = tts_key_path(&app, provider.as_deref().unwrap_or(""))?;
    if api_key.is_empty() {
        let _ = std::fs::remove_file(path);
        return Ok(());
    }
    let enc = dpapi_protect(api_key.as_bytes())?;
    std::fs::write(path, enc).map_err(|e| e.to_string())
}

#[cfg(windows)]
#[tauri::command]
pub fn get_tts_key(app: AppHandle, provider: Option<String>) -> Result<String, String> {
    let path = tts_key_path(&app, provider.as_deref().unwrap_or(""))?;
    let enc = std::fs::read(&path).map_err(|_| "".to_string())?;
    if enc.is_empty() { return Ok("".to_string()); }
    let dec = dpapi_unprotect(&enc)?;
    String::from_utf8(dec).map_err(|e| e.to_string())
}

/// 语音识别（ASR）密钥单独存一份：与聊天密钥、TTS 密钥互不覆盖
/// （聊天换供应商时不该把语音识别一起清掉，反之亦然）。
#[cfg(windows)]
fn asr_key_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("asr_key.bin"))
}

/// 存 ASR 密钥（Windows/DPAPI）。空字符串 = 清除。
#[cfg(windows)]
#[tauri::command]
pub fn set_asr_key(app: AppHandle, api_key: String) -> Result<(), String> {
    if api_key.is_empty() {
        let _ = std::fs::remove_file(asr_key_path(&app)?);
        return Ok(());
    }
    let enc = dpapi_protect(api_key.as_bytes())?;
    std::fs::write(asr_key_path(&app)?, enc).map_err(|e| e.to_string())
}

/// 读**用户自己存的** ASR 密钥（Windows/DPAPI）。没存过、存坏了都返回空串。
///
/// 刻意不套内置默认值：这条只用来给设置弹窗回填，绝不能把内置默认 Key 显示到界面上
/// （否则用户一复制，内置 Key 就流出去被刷额度了）。"能不能用"由 asr_key_ready 回答。
#[cfg(windows)]
pub(crate) fn read_stored_asr_key(app: &AppHandle) -> String {
    let Ok(path) = asr_key_path(app) else { return String::new() };
    let Ok(enc) = std::fs::read(&path) else { return String::new() };
    if enc.is_empty() { return String::new(); }
    // 解密失败也当"没有自己的 Key"：下一步会回退到内置默认值，功能照样能用，
    // 没必要为此把整条语音链卡死
    dpapi_unprotect(&enc)
        .ok()
        .and_then(|d| String::from_utf8(d).ok())
        .unwrap_or_default()
}

#[cfg(windows)]
#[tauri::command]
pub fn get_asr_key(app: AppHandle) -> Result<String, String> {
    Ok(read_stored_asr_key(&app))
}

/// 按供应商分槽的 API Key 存储：`{"deepseek":"sk-...","openai":"sk-..."}`。
type ApiKeyStore = std::collections::BTreeMap<String, String>;

/// 解析存储内容。
///
/// 旧版本只存"一整串 Key"（不是 JSON）。升级时把它当成 `__legacy`，用户不需要重新填写；
/// 之后任意一次保存都会把它归入当时选中的供应商（一份 Key 只可能属于一个）。
fn api_key_store_parse(raw: &str) -> ApiKeyStore {
    let raw = raw.trim();
    if raw.is_empty() {
        return ApiKeyStore::new();
    }
    if let Ok(map) = serde_json::from_str::<ApiKeyStore>(raw) {
        return map;
    }
    let mut map = ApiKeyStore::new();
    map.insert("__legacy".to_string(), raw.to_string());
    map
}

fn api_key_store_serialize(map: &ApiKeyStore) -> Result<String, String> {
    serde_json::to_string(map).map_err(|e| e.to_string())
}

fn api_key_store_apply(map: &mut ApiKeyStore, scope: &str, api_key: &str) {
    let scope = if scope.trim().is_empty() { "default" } else { scope.trim() };
    let key = api_key.trim();
    if key.is_empty() {
        map.remove(scope);
        return;
    }
    map.insert(scope.to_string(), key.to_string());
}

/// 首次读取时的迁移：把旧版单 Key 归到调用方指定的供应商名下。
///
/// **不能**在 set_api_key 里顺手删 `__legacy`：那样用户只要先给任意一个供应商存过 Key
/// （比如新增的 OpenAI），还没被读取过的旧 DeepSeek Key 就被永久删掉了 —— 真实踩过。
/// 改成"第一次读到某个供应商时才把它领走"，之后它只属于那个供应商。
fn api_key_store_adopt_legacy(map: &mut ApiKeyStore, scope: &str) -> Option<String> {
    let scope = scope.trim();
    if scope.is_empty() {
        return None;
    }
    let legacy = map.remove("__legacy")?;
    let key = legacy.trim().to_string();
    if key.is_empty() {
        return None;
    }
    map.insert(scope.to_string(), key.clone());
    Some(key)
}

/// 只查槽位，不做旧版兜底（旧版由 adopt_legacy 在读取路径上一次性迁移）
fn api_key_store_lookup(map: &ApiKeyStore, scope: &str) -> Option<String> {
    map.get(scope.trim())
        .map(|k| k.trim().to_string())
        .filter(|k| !k.is_empty())
}

/// 存储 API Key（DPAPI 加密到应用数据目录，不明文存 localStorage）。
///
/// `scope` = 供应商 id（deepseek / openai / custom …）。以前只有一份全局 Key，
/// 切换供应商后旧 Key 会被直接发给新厂商（401，且 Key 泄露给别家）。
#[cfg(windows)]
#[tauri::command]
pub fn set_api_key(app: AppHandle, scope: String, api_key: String) -> Result<(), String> {
    let mut map = api_key_store_parse(&read_api_key_store(&app));
    api_key_store_apply(&mut map, &scope, &api_key);
    write_api_key_store(&app, &api_key_store_serialize(&map)?)
}

/// 读取 API Key（DPAPI 解密）。没有该供应商的槽位时，把旧版单 Key 领到当前供应商名下。
#[cfg(windows)]
#[tauri::command]
pub fn get_api_key(app: AppHandle, scope: String) -> Result<String, String> {
    let mut map = api_key_store_parse(&read_api_key_store(&app));
    if let Some(k) = api_key_store_lookup(&map, &scope) {
        return Ok(k);
    }
    if let Some(k) = api_key_store_adopt_legacy(&mut map, &scope) {
        let _ = write_api_key_store(&app, &api_key_store_serialize(&map).unwrap_or_default());
        return Ok(k);
    }
    Err("未设置 API Key".to_string())
}

#[cfg(windows)]
fn read_api_key_store(app: &AppHandle) -> String {
    let Ok(path) = api_key_path(app) else {
        return String::new();
    };
    let Ok(enc) = std::fs::read(&path) else {
        return String::new();
    };
    dpapi_unprotect(&enc)
        .ok()
        .and_then(|b| String::from_utf8(b).ok())
        .unwrap_or_default()
}

#[cfg(windows)]
fn write_api_key_store(app: &AppHandle, raw: &str) -> Result<(), String> {
    let enc = dpapi_protect(raw.as_bytes())?;
    std::fs::write(api_key_path(app)?, enc).map_err(|e| e.to_string())
}

/// macOS 上 API Key 存 Keychain（通用密码项），不落盘、也不写 localStorage。
/// 服务名用应用的 bundle identifier，与 tauri.conf.json 的 identifier 对齐。
#[cfg(target_os = "macos")]
const KEYCHAIN_SERVICE: &str = "com.wumiu.petra.apikey";
#[cfg(target_os = "macos")]
const KEYCHAIN_ACCOUNT: &str = "petra";

/// TTS 与聊天 API Key 使用不同的 Keychain 项，互不覆盖。
#[cfg(target_os = "macos")]
const TTS_KEYCHAIN_SERVICE: &str = "com.wumiu.petra.ttskey";

/// TTS 在钥匙串里的账户名：火山/百炼各一条，互不覆盖
#[cfg(target_os = "macos")]
fn tts_secret_account(provider: &str) -> &'static str {
    if tts_key_slot(provider) == "aliyun" { "tts_key_aliyun" } else { "tts_key" }
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn set_tts_key(api_key: String, provider: Option<String>) -> Result<(), String> {
    let account = tts_secret_account(provider.as_deref().unwrap_or(""));
    // 与聊天密钥一致：参数直接传给 security，不经过 shell，也不记录密钥。
    // 空字符串保存为空值，表示用户已清除 TTS 密钥。
    let status = hidden_command("/usr/bin/security")
        .args([
            "add-generic-password",
            "-U",
            "-a",
            account,
            "-s",
            TTS_KEYCHAIN_SERVICE,
            "-w",
            api_key.as_str(),
        ])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|e| format!("写入 TTS 钥匙串失败: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("写入 TTS 钥匙串失败（security 退出码 {status}）"))
    }
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn get_tts_key(provider: Option<String>) -> Result<String, String> {
    let account = tts_secret_account(provider.as_deref().unwrap_or(""));
    let out = hidden_command("/usr/bin/security")
        .args([
            "find-generic-password",
            "-a",
            account,
            "-s",
            TTS_KEYCHAIN_SERVICE,
            "-w",
        ])
        .output()
        .map_err(|e| format!("读取 TTS 钥匙串失败: {e}"))?;
    if !out.status.success() {
        return Err("未设置 TTS API Key 或钥匙串不可用".to_string());
    }
    String::from_utf8(out.stdout)
        .map(|key| key.trim().to_string())
        .map_err(|_| "TTS API Key 编码无效".to_string())
}

/// 语音识别（ASR）用独立的 Keychain 项，与聊天密钥、TTS 密钥互不覆盖。
#[cfg(target_os = "macos")]
const ASR_KEYCHAIN_SERVICE: &str = "com.wumiu.petra.asrkey";

/// 存 ASR 密钥（macOS/Keychain）。空字符串 = 删掉该项。
#[cfg(target_os = "macos")]
#[tauri::command]
pub fn set_asr_key(_app: AppHandle, api_key: String) -> Result<(), String> {
    if api_key.is_empty() {
        // 删除不存在的项会返回非零，这里按"清干净了"看待，不打扰用户
        let _ = hidden_command("/usr/bin/security")
            .args([
                "delete-generic-password",
                "-a",
                KEYCHAIN_ACCOUNT,
                "-s",
                ASR_KEYCHAIN_SERVICE,
            ])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        return Ok(());
    }
    let status = hidden_command("/usr/bin/security")
        .args([
            "add-generic-password",
            "-U",
            "-a",
            KEYCHAIN_ACCOUNT,
            "-s",
            ASR_KEYCHAIN_SERVICE,
            "-w",
            api_key.as_str(),
        ])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|e| format!("写入语音识别钥匙串失败: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("写入语音识别钥匙串失败（security 退出码 {status}）"))
    }
}

/// 读**用户自己存的** ASR 密钥（macOS/Keychain）。没存过返回空串，见 Windows 版注释。
#[cfg(target_os = "macos")]
pub(crate) fn read_stored_asr_key(_app: &AppHandle) -> String {
    hidden_command("/usr/bin/security")
        .args([
            "find-generic-password",
            "-a",
            KEYCHAIN_ACCOUNT,
            "-s",
            ASR_KEYCHAIN_SERVICE,
            "-w",
        ])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default()
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn get_asr_key(app: AppHandle) -> Result<String, String> {
    Ok(read_stored_asr_key(&app))
}

/// 存储 API Key 到 Keychain（-U 表示已存在就更新，避免堆出重复项）。
///
/// 参数以数组传给 security，不经过 shell，key 里的特殊字符不会被展开；
/// 全程不把 key 写进日志。
#[cfg(target_os = "macos")]
#[tauri::command]
pub fn set_api_key(scope: String, api_key: String) -> Result<(), String> {
    let mut map = api_key_store_parse(&read_api_key_store());
    api_key_store_apply(&mut map, &scope, &api_key);
    write_api_key_store(&api_key_store_serialize(&map)?)
}

/// 从 Keychain 读取 API Key（-w 只输出密码本身，不带其它字段）。
///
/// 存的内容是"供应商 → Key"的 JSON；旧版本存的是裸 Key，由 api_key_store_parse 兼容。
#[cfg(target_os = "macos")]
#[tauri::command]
pub fn get_api_key(scope: String) -> Result<String, String> {
    let mut map = api_key_store_parse(&read_api_key_store());
    if let Some(k) = api_key_store_lookup(&map, &scope) {
        return Ok(k);
    }
    if let Some(k) = api_key_store_adopt_legacy(&mut map, &scope) {
        let _ = write_api_key_store(&api_key_store_serialize(&map).unwrap_or_default());
        return Ok(k);
    }
    Err("未设置 API Key".to_string())
}

#[cfg(target_os = "macos")]
fn read_api_key_store() -> String {
    let out = hidden_command("/usr/bin/security")
        .args([
            "find-generic-password",
            "-a",
            KEYCHAIN_ACCOUNT,
            "-s",
            KEYCHAIN_SERVICE,
            "-w",
        ])
        .output();
    match out {
        Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).trim().to_string(),
        _ => String::new(),
    }
}

#[cfg(target_os = "macos")]
fn write_api_key_store(raw: &str) -> Result<(), String> {
    let status = hidden_command("/usr/bin/security")
        .args([
            "add-generic-password",
            "-U",
            "-a",
            KEYCHAIN_ACCOUNT,
            "-s",
            KEYCHAIN_SERVICE,
            "-w",
            raw,
        ])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|e| format!("写入钥匙串失败: {e}"))?;
    if status.success() {
        log_line("set_api_key: 已写入 Keychain");
        Ok(())
    } else {
        Err(format!("写入钥匙串失败（security 退出码 {status}）"))
    }
}

/// Linux 上 API Key 的两条存储路径：
///   1. 桌面 Secret Service（secret-tool 命令行）—— GNOME Keyring / KWallet 提供，
///      按用户登录密钥环加密，语义上最接近 Windows DPAPI / macOS Keychain；
///   2. 退化到 ~/.config/petra/api_key（权限 600）—— 明文，只是"不给同机其它用户读"。
///
/// 为什么必须留退路：Secret Service 依赖桌面组件在运行，纯 Wayland 合成器 + 自建会话、
/// SSH 里启动、或根本没装 keyring 时都不可用。这正是 Linux 与 Windows/macOS 的实质差别：
/// 前两者有操作系统级、必然存在的每用户密钥保护（DPAPI 绑定登录凭据、Keychain 由
/// securityd 托管），Linux 没有等价的统一保证，所以只能"能加密就加密，不能就 600 明文"，
/// 并如实写进日志。
#[cfg(target_os = "linux")]
const SECRET_TOOL_SERVICE: &str = "petra";
#[cfg(target_os = "linux")]
const SECRET_TOOL_ACCOUNT: &str = "api_key";

/// API Key 的降级落盘位置：$XDG_CONFIG_HOME/petra/api_key（默认 ~/.config/petra/api_key）。
#[cfg(target_os = "linux")]
fn linux_key_file(name: &str) -> Result<std::path::PathBuf, String> {
    let base = match std::env::var_os("XDG_CONFIG_HOME") {
        Some(v) if !v.is_empty() => std::path::PathBuf::from(v),
        _ => std::env::var_os("HOME")
            .map(std::path::PathBuf::from)
            .ok_or_else(|| "无法确定配置目录（HOME 未设置）".to_string())?
            .join(".config"),
    };
    Ok(base.join("petra").join(name))
}

#[cfg(target_os = "linux")]
fn linux_api_key_file() -> Result<std::path::PathBuf, String> {
    linux_key_file("api_key")
}

/// 语音识别密钥的降级落盘位置：~/.config/petra/asr_key（同样 600 权限）。
#[cfg(target_os = "linux")]
fn linux_asr_key_file() -> Result<std::path::PathBuf, String> {
    linux_key_file("asr_key")
}

/// TTS 密钥的降级落盘位置：~/.config/petra/tts_key（同样 600 权限）。
#[cfg(target_os = "linux")]
fn linux_tts_key_file(provider: &str) -> Result<std::path::PathBuf, String> {
    // 火山沿用老文件名，百炼单独一个，两边互不覆盖
    linux_key_file(if tts_key_slot(provider) == "aliyun" { "tts_key_aliyun" } else { "tts_key" })
}

/// 从 Secret Service 读密码：键不存在、keyring 没运行、secret-tool 没装都返回 None。
#[cfg(target_os = "linux")]
fn secret_tool_lookup_for(account: &str) -> Option<String> {
    let out = hidden_command("secret-tool")
        .args([
            "lookup",
            "service",
            SECRET_TOOL_SERVICE,
            "username",
            account,
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if v.is_empty() {
        None
    } else {
        Some(v)
    }
}

#[cfg(target_os = "linux")]
fn secret_tool_lookup() -> Option<String> {
    secret_tool_lookup_for(SECRET_TOOL_ACCOUNT)
}

/// 把密码写进 Secret Service：值走 stdin，不经过 shell，也不会出现在进程命令行里。
#[cfg(target_os = "linux")]
fn secret_tool_store_for(account: &str, label: &str, secret: &str) -> bool {
    let spawned = hidden_command("secret-tool")
        .args([
            "store",
            &format!("--label={label}"),
            "service",
            SECRET_TOOL_SERVICE,
            "username",
            account,
        ])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn();
    let Ok(mut child) = spawned else {
        return false;
    };
    if let Some(mut si) = child.stdin.take() {
        // 写完就 drop，关掉管道；否则 secret-tool 会一直等 EOF
        let _ = si.write_all(secret.as_bytes());
    }
    matches!(child.wait(), Ok(s) if s.success())
}

#[cfg(target_os = "linux")]
fn secret_tool_store(api_key: &str) -> bool {
    secret_tool_store_for(SECRET_TOOL_ACCOUNT, "Petra API Key", api_key)
}

/// 把密钥写进 600 权限文件（Secret Service 不可用时的退路）。
/// 抽出来是因为 API Key 和语音识别密钥走完全一样的落盘语义。
#[cfg(target_os = "linux")]
fn write_private_file(path: &std::path::Path, secret: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("创建配置目录失败: {e}"))?;
    }
    {
        use std::os::unix::fs::OpenOptionsExt;
        // mode(0o600) 让文件从出现的第一刻起就只有本用户可读写，
        // 避免"先创建、再 chmod"之间那段可被同机其它用户读到的窗口。
        // 注意：文件已存在时 open 的 mode 不生效，所以下面再补一次 set_permissions。
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)
            .map_err(|e| format!("写入密钥失败: {e}"))?;
        f.write_all(secret.as_bytes())
            .map_err(|e| format!("写入密钥失败: {e}"))?;
    }
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

/// 语音识别的 Secret Service 账号名，与聊天密钥分开存。
#[cfg(target_os = "linux")]
const ASR_SECRET_ACCOUNT: &str = "asr_key";

/// 存 ASR 密钥（Linux）：优先 Secret Service，失败落 600 权限文件。
#[cfg(target_os = "linux")]
#[tauri::command]
pub fn set_asr_key(_app: AppHandle, api_key: String) -> Result<(), String> {
    let path = linux_asr_key_file()?;
    if api_key.is_empty() {
        // 同 set_tts_key：清空时必须无条件删降级文件，否则 get_asr_key 会把旧 Key 读回来
        let _ = secret_tool_store_for(ASR_SECRET_ACCOUNT, "Petra ASR Key", "");
        let _ = std::fs::remove_file(&path);
        return Ok(());
    }
    if secret_tool_store_for(ASR_SECRET_ACCOUNT, "Petra ASR Key", &api_key) {
        let _ = std::fs::remove_file(&path);
        log_line("set_asr_key: 已写入 Secret Service");
        return Ok(());
    }
    write_private_file(&path, &api_key)?;
    log_line("set_asr_key: Secret Service 不可用，已写入 ~/.config/petra/asr_key（权限 600）");
    Ok(())
}

/// 读**用户自己存的** ASR 密钥（Linux）：先 Secret Service，再降级文件，都没有返回空串。
#[cfg(target_os = "linux")]
pub(crate) fn read_stored_asr_key(_app: &AppHandle) -> String {
    if let Some(v) = secret_tool_lookup_for(ASR_SECRET_ACCOUNT) {
        return v;
    }
    linux_asr_key_file()
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .map(|v| v.trim().to_string())
        .unwrap_or_default()
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub fn get_asr_key(app: AppHandle) -> Result<String, String> {
    Ok(read_stored_asr_key(&app))
}

/// TTS 密钥的 Secret Service 账户名（与 api_key / asr_key 分开存，互不覆盖）。
#[cfg(target_os = "linux")]
fn tts_secret_account(provider: &str) -> &'static str {
    if tts_key_slot(provider) == "aliyun" { "tts_key_aliyun" } else { "tts_key" }
}

/// 存 TTS 密钥（Linux）：优先 Secret Service，失败落 600 权限文件。
///
/// 之前 **Linux 上根本没有 set_tts_key / get_tts_key**，但 generate_handler! 是
/// 三平台共享的列表 —— Linux 目标会直接报 "cannot find function"。这个缺口
/// 只有真正在 Linux 上编译才会暴露，所以一直没被发现。
#[cfg(target_os = "linux")]
#[tauri::command]
pub fn set_tts_key(_app: AppHandle, api_key: String, provider: Option<String>) -> Result<(), String> {
    let account = tts_secret_account(provider.as_deref().unwrap_or(""));
    let path = linux_tts_key_file(provider.as_deref().unwrap_or(""))?;
    if api_key.is_empty() {
        // 清空时必须**无条件**删掉降级文件：secret_tool_lookup_for 会把空值过滤成 None，
        // 于是 get_tts_key 会回落读这个文件，把刚清掉的旧 Key 又"复活"出来
        // （以前只在 keyring 写入失败时才删）。
        let _ = secret_tool_store_for(account, "Petra TTS Key", "");
        let _ = std::fs::remove_file(&path);
        return Ok(());
    }
    if secret_tool_store_for(account, "Petra TTS Key", &api_key) {
        let _ = std::fs::remove_file(&path);
        log_line("set_tts_key: 已写入 Secret Service");
        return Ok(());
    }
    write_private_file(&path, &api_key)?;
    log_line("set_tts_key: Secret Service 不可用，已写入 ~/.config/petra/tts_key（权限 600）");
    Ok(())
}

/// 读 TTS 密钥（Linux）：先 Secret Service，再降级文件。
#[cfg(target_os = "linux")]
#[tauri::command]
pub fn get_tts_key(_app: AppHandle, provider: Option<String>) -> Result<String, String> {
    let account = tts_secret_account(provider.as_deref().unwrap_or(""));
    if let Some(v) = secret_tool_lookup_for(account) {
        return Ok(v);
    }
    let path = linux_tts_key_file(provider.as_deref().unwrap_or(""))?;
    let v = std::fs::read_to_string(&path).map_err(|_| "未设置 TTS Key".to_string())?;
    let v = v.trim().to_string();
    if v.is_empty() {
        return Err("未设置 TTS Key".to_string());
    }
    Ok(v)
}

/// 存储 API Key（Linux）：优先 Secret Service，失败落 600 权限文件。
#[cfg(target_os = "linux")]
#[tauri::command]
pub fn set_api_key(scope: String, api_key: String) -> Result<(), String> {
    let mut map = api_key_store_parse(&read_api_key_store());
    api_key_store_apply(&mut map, &scope, &api_key);
    write_api_key_store(&api_key_store_serialize(&map)?)
}

/// 读取 API Key（Linux）：先 Secret Service，再降级文件。
#[cfg(target_os = "linux")]
#[tauri::command]
pub fn get_api_key(scope: String) -> Result<String, String> {
    let mut map = api_key_store_parse(&read_api_key_store());
    if let Some(k) = api_key_store_lookup(&map, &scope) {
        return Ok(k);
    }
    if let Some(k) = api_key_store_adopt_legacy(&mut map, &scope) {
        let _ = write_api_key_store(&api_key_store_serialize(&map).unwrap_or_default());
        return Ok(k);
    }
    Err("未设置 API Key".to_string())
}

#[cfg(target_os = "linux")]
fn read_api_key_store() -> String {
    if let Some(v) = secret_tool_lookup() {
        return v;
    }
    let Ok(path) = linux_api_key_file() else {
        return String::new();
    };
    std::fs::read_to_string(&path).unwrap_or_default()
}

#[cfg(target_os = "linux")]
fn write_api_key_store(raw: &str) -> Result<(), String> {
    if secret_tool_store(raw) {
        // 成功写进 keyring 时顺手清掉旧的降级文件，避免留下两个不一致的副本
        if let Ok(path) = linux_api_key_file() {
            let _ = std::fs::remove_file(&path);
        }
        log_line("set_api_key: 已写入 Secret Service");
        return Ok(());
    }
    write_private_file(&linux_api_key_file()?, raw)?;
    log_line("set_api_key: Secret Service 不可用，已写入 ~/.config/petra/api_key（权限 600）");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 旧版存的是"一整串 Key"：第一次读到某个供应商时把它领走，之后只属于那个供应商。
    #[test]
    fn api_key_store_adopts_legacy_on_first_read() {
        let mut map = api_key_store_parse("sk-legacy-123");
        // 槽位是空的
        assert_eq!(api_key_store_lookup(&map, "deepseek"), None);
        // 读取时领走
        assert_eq!(api_key_store_adopt_legacy(&mut map, "deepseek").as_deref(), Some("sk-legacy-123"));
        assert_eq!(api_key_store_lookup(&map, "deepseek").as_deref(), Some("sk-legacy-123"));
        // 只领一次：别的供应商拿不到了（不会把旧 Key 发给别家）
        assert_eq!(api_key_store_adopt_legacy(&mut map, "openai"), None);
        assert_eq!(api_key_store_lookup(&map, "openai"), None);
    }

    /// 分供应商保存：互不覆盖，读各自的那一份。
    #[test]
    fn api_key_store_keeps_providers_separate() {
        let mut map = ApiKeyStore::new();
        api_key_store_apply(&mut map, "deepseek", "sk-ds");
        api_key_store_apply(&mut map, "openai", "sk-oa");
        assert_eq!(api_key_store_lookup(&map, "deepseek").as_deref(), Some("sk-ds"));
        assert_eq!(api_key_store_lookup(&map, "openai").as_deref(), Some("sk-oa"));
        assert_eq!(api_key_store_lookup(&map, "qwen"), None);
        // 序列化后能原样读回
        let raw = api_key_store_serialize(&map).unwrap();
        let back = api_key_store_parse(&raw);
        assert_eq!(back, map);
    }

    /// 给某个供应商保存 Key 时**不能**动旧版单 Key：否则用户先配了别家，
    /// 还没被读过的旧 Key 就被永久删了（真实踩过的数据丢失）。
    #[test]
    fn api_key_store_save_never_drops_legacy() {
        let mut map = api_key_store_parse("sk-legacy-123");
        api_key_store_apply(&mut map, "openai", "sk-new");
        assert_eq!(api_key_store_lookup(&map, "openai").as_deref(), Some("sk-new"));
        // legacy 还在，等它自己的供应商来领
        assert_eq!(api_key_store_adopt_legacy(&mut map, "deepseek").as_deref(), Some("sk-legacy-123"));
        assert_eq!(api_key_store_lookup(&map, "deepseek").as_deref(), Some("sk-legacy-123"));
    }

    /// 保存空串 = 清空该供应商的槽位，不影响其它供应商。
    #[test]
    fn api_key_store_clear_only_removes_one_slot() {
        let mut map = ApiKeyStore::new();
        api_key_store_apply(&mut map, "deepseek", "sk-ds");
        api_key_store_apply(&mut map, "openai", "sk-oa");
        api_key_store_apply(&mut map, "deepseek", "   ");
        assert_eq!(api_key_store_lookup(&map, "deepseek"), None);
        assert_eq!(api_key_store_lookup(&map, "openai").as_deref(), Some("sk-oa"));
    }
}
