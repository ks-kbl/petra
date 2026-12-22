//! Shell 命令白名单校验与执行，以及给网页兜底用的 HTTP / 图片下载辅助。

use crate::{hidden_command, log_line};

/// 从 URL 下载图片并存到桌面。
///
/// 为什么不放心让 WebView 去 fetch：生图返回的地址常在 Cloudflare R2 这类对象存储上，
/// 没有 CORS 头，网页里 `fetch()` 直接报 **Failed to fetch**；而且图片动辄 2~3MB、要下
/// 半分钟。交给 Rust（reqwest，无 CORS 约束、超时可控）最稳。
#[tauri::command]
pub async fn save_image_from_url(url: String, name_hint: String) -> Result<String, String> {
    if url.trim().is_empty() {
        return Err("图片地址是空的".into());
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(180))
        .build()
        .map_err(|e| format!("HTTP client: {e}"))?;
    let resp = client
        .get(url.trim())
        .send()
        .await
        .map_err(|e| format!("下载图片失败：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下载图片失败：HTTP {}", resp.status()));
    }
    let ext = match resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
    {
        t if t.contains("jpeg") => "jpg",
        t if t.contains("webp") => "webp",
        _ => "png",
    };
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取图片数据失败：{e}"))?;
    write_desktop_image(&bytes, ext, &name_hint)
}

/// 由 Rust 代替 WebView 发一次 JSON POST（聊天请求的兜底通道）。
///
/// 为什么要它：WebView 里的 `fetch` 偶尔会直接报 `Failed to fetch` —— 同一时刻
/// Rust 侧的 reqwest 却能正常访问（天气、歌词都是 Rust 发的）。原因五花八门：
/// 中转站的 CORS/证书链、Chromium 的 TLS 策略、连接被中间设备掐断…… 与其逐个排查，
/// 不如在网页端彻底失败时用 Rust 再发一次——**同一份请求体、同一个 Key**，能通就行。
///
/// 返回 `{ status, body }`；HTTP 非 2xx 也算成功返回（交给前端按状态码解释）。
#[tauri::command]
pub async fn http_post_json(
    url: String,
    headers: Vec<Vec<String>>,
    body: String,
    timeout_secs: Option<u64>,
) -> Result<serde_json::Value, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(timeout_secs.unwrap_or(120)))
        .build()
        .map_err(|e| format!("HTTP client: {e}"))?;
    let mut req = client.post(url.trim()).body(body);
    for pair in headers {
        if pair.len() == 2 {
            req = req.header(pair[0].as_str(), pair[1].as_str());
        }
    }
    let resp = req.send().await.map_err(|e| format!("Rust 侧请求失败：{e}"))?;
    let status = resp.status().as_u16();
    let text = resp.text().await.map_err(|e| format!("读取响应失败：{e}"))?;
    Ok(serde_json::json!({ "status": status, "body": text }))
}

/// 把图片字节写到桌面（文件名 `提示-时间戳.ext`，重名自动加序号）
pub(crate) fn write_desktop_image(bytes: &[u8], ext: &str, name_hint: &str) -> Result<String, String> {
    if bytes.is_empty() {
        return Err("生成的图片是空的".into());
    }
    let dir = desktop_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建桌面目录失败：{e}"))?;

    // 文件名：用户给的提示（可选）+ 时间戳；去掉路径分隔符与 Windows 非法字符
    let now = chrono::Local::now();
    let stem_hint: String = name_hint
        .trim()
        .chars()
        .filter(|c| !matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .take(40)
        .collect();
    let stem = if stem_hint.is_empty() {
        format!("Petra-{}", now.format("%Y%m%d-%H%M%S"))
    } else {
        format!("{}-{}", stem_hint, now.format("%Y%m%d-%H%M%S"))
    };
    let mut path = dir.join(format!("{stem}.{ext}"));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{stem}-{n}.{ext}"));
        n += 1;
    }
    std::fs::write(&path, &bytes).map_err(|e| format!("写入图片失败：{e}"))?;
    log_line(&format!("[image] 已保存 {} ({} bytes)", path.display(), bytes.len()));
    Ok(path.to_string_lossy().to_string())
}

/// 桌面目录：Windows 是 %USERPROFILE%\Desktop，macOS/Linux 是 $HOME/Desktop。
/// 取不到时退回临时目录，保证导出不会因为环境异常而失败。
///
/// Linux 理论上应读 XDG user-dirs 的 XDG_DESKTOP_DIR（桌面目录可能被本地化成
/// "桌面"或其它名字），但那要多解析一个配置文件；导出功能只在桌面上放一份文件，
/// 退回 $HOME/Desktop 的收益/成本比更好，且与 macOS 版行为一致。
#[cfg(windows)]
pub(crate) fn desktop_dir() -> std::path::PathBuf {
    // 必须问系统：用户很可能把"桌面"挪到了别的盘（这台机器就是 D:\桌面）、
    // 或者被 OneDrive 重定向成 OneDrive\\桌面。直接拼 %USERPROFILE%\\Desktop 会
    // 写到一个**不是桌面**的目录里，用户根本看不见文件。
    use windows::Win32::System::Com::CoTaskMemFree;
    use windows::Win32::UI::Shell::{SHGetKnownFolderPath, FOLDERID_Desktop, KF_FLAG_DEFAULT};
    unsafe {
        if let Ok(psz) = SHGetKnownFolderPath(&FOLDERID_Desktop, KF_FLAG_DEFAULT, None) {
            let p = psz.to_string().unwrap_or_default();
            CoTaskMemFree(Some(psz.0 as *const _));
            if !p.trim().is_empty() {
                return std::path::PathBuf::from(p);
            }
        }
    }
    // 兜底：还是老办法（系统接口异常时至少能落个地方）
    std::env::var_os("USERPROFILE")
        .map(std::path::PathBuf::from)
        .map(|p| p.join("Desktop"))
        .unwrap_or_else(std::env::temp_dir)
}

#[cfg(not(windows))]
pub(crate) fn desktop_dir() -> std::path::PathBuf {
    std::env::var_os("HOME")
        .map(std::path::PathBuf::from)
        .map(|p| p.join("Desktop"))
        .unwrap_or_else(std::env::temp_dir)
}

/// 命令安全校验：白名单模式，只允许已知安全的查询类命令。
/// 打开软件请走 `launch_application`，不需要 shell。
#[cfg(windows)]
fn validate_shell_command(command: &str) -> Result<(), String> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return Err("命令为空".into());
    }
    // 控制字符（含换行/回车）一律拒绝：cmd 会把内嵌换行当作语句分隔符执行，
    // 只拦 &|><` 会被 `ipconfig\n恶意命令` 这类 payload 绕过（白名单只看首 token）。
    // 同时拒绝 %（环境变量展开）、^（cmd 转义符）、;（for 等块语句分隔符）。
    if trimmed.chars().any(|c| c.is_control() || c == '%' || c == '^' || c == ';') {
        return Err("命令被拦截（不允许控制字符 / % / ^ / ;）".into());
    }
    // 链式/重定向一律拦截
    if trimmed.contains('&') || trimmed.contains('|') || trimmed.contains('>')
        || trimmed.contains('<') || trimmed.contains('`')
    {
        return Err("命令被拦截（不允许链式/重定向/反引号）".into());
    }
    // 提取首个 token（命令名），支持带路径参数的调用
    let first = trimmed.split_whitespace().next().unwrap_or("");
    let cmd = first
        .rsplit('\\')
        .next()
        .unwrap_or(first)
        .to_lowercase();
    // 白名单：仅允许安全的查询/信息类命令
    const ALLOWED: &[&str] = &[
        // 网络
        "ipconfig", "ping", "netstat", "nslookup", "tracert", "pathping",
        "arp", "getmac", "nbtstat",
        // 系统信息（只读）
        "systeminfo", "hostname", "whoami", "ver", "vol", "date", "time",
        "driverquery",
        // 进程/服务（只读查询）
        "tasklist", "tasklist.exe", "query",
        // 文件/目录（只读）
        "dir", "tree", "type", "where",
        // 其他安全
        "echo", "set", "chcp", "cls", "color", "title",
    ];
    if !ALLOWED.iter().any(|a| cmd == *a) {
        return Err(format!(
            "命令被拦截（不在白名单内：{cmd}）。小助手仅支持查询类命令，打开软件请直接说"
        ));
    }
    Ok(())
}

/// 命令安全校验（macOS / Linux）：白名单是这两个系统上常见的只读查询命令。
/// 注入防护与 Windows 版思路一致：控制字符、% ^ ; 与链式/重定向/变量展开/子 shell 一律拦截。
///
/// 白名单刻意收得很窄：凡是既能读又能改的（ifconfig / networksetup / pmset /
/// sysctl / launchctl / route / find -exec）都不放进来，避免"只读命令"被用成写命令。
/// 列表里少数 macOS 专属项（sw_vers）在 Linux 上只是"允许但执行会失败"，不放宽也不收紧。
#[cfg(unix)]
fn validate_shell_command(command: &str) -> Result<(), String> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return Err("命令为空".into());
    }
    // 控制字符含换行/回车：sh 会把内嵌换行当作语句分隔符执行。
    if trimmed
        .chars()
        .any(|c| c.is_control() || c == '%' || c == '^' || c == ';')
    {
        return Err("命令被拦截（不允许控制字符 / % / ^ / ;）".into());
    }
    // 链式/重定向/变量展开/子 shell 一律拦截
    if trimmed.contains('&')
        || trimmed.contains('|')
        || trimmed.contains('>')
        || trimmed.contains('<')
        || trimmed.contains('\u{60}')
        || trimmed.contains('$')
        || trimmed.contains('(')
        || trimmed.contains(')')
    {
        return Err("命令被拦截（不允许链式/重定向/变量展开/子 shell）".into());
    }
    // 提取首个 token（命令名），支持 /usr/bin/xxx 这种带路径的调用
    let first = trimmed.split_whitespace().next().unwrap_or("");
    let cmd = first.rsplit('/').next().unwrap_or(first).to_lowercase();
    // 白名单：仅允许只读的查询/信息类命令
    const ALLOWED: &[&str] = &[
        // 网络（只读探测）
        "ping", "traceroute", "nslookup", "dig", "host", "netstat",
        // 系统信息（只读）
        "sw_vers", "hostname", "whoami", "id", "uname", "uptime", "date", "df", "du",
        // 进程（只读查询）
        "ps", "lsof",
        // 文件/目录（只读）
        "ls", "pwd", "cat", "head", "tail", "wc", "file", "stat",
        // 其他安全
        "echo", "which", "whereis",
    ];
    if !ALLOWED.iter().any(|a| cmd == *a) {
        return Err(format!(
            "命令被拦截（不在白名单内：{cmd}）。小助手仅支持查询类命令，打开软件请直接说"
        ));
    }
    Ok(())
}

/// 小助手 shell 调用：执行命令（chcp 65001 切 UTF-8 避免中文乱码），返回输出；
/// 15s 超时并强制终止子进程。仅由前端在用户确认气泡允许后调用。
/// 注意：普通“打开软件”请求应走 launch_application，不要用本命令。
#[tauri::command]
pub fn run_shell(command: String) -> Result<String, String> {
    use std::io::Read;
    use std::time::Duration;

    validate_shell_command(&command)?;
    log_line(&format!("run_shell: {command}"));
    // Windows：chcp 65001 切 UTF-8 代码页，避免 cmd 内置命令 GBK 输出乱码
    #[cfg(windows)]
    let full = format!("chcp 65001>nul & {command}");
    #[cfg(windows)]
    let mut cmd = {
        let mut c = hidden_command("cmd");
        c.args(["/C", &full]);
        c
    };
    // macOS / Linux：交给 /bin/sh -c（白名单与注入防护已在 validate_shell_command 里做过）
    #[cfg(unix)]
    let mut cmd = {
        let mut c = hidden_command("/bin/sh");
        c.args(["-c", &command]);
        c
    };
    let mut child = cmd
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| format!("启动失败: {e}"))?;

    // 后台线程读 stdout/stderr，避免大输出阻塞
    let (otx, orx) = std::sync::mpsc::channel();
    let mut out = child.stdout.take().ok_or("无输出")?;
    std::thread::spawn(move || {
        let mut v: Vec<u8> = Vec::new();
        let _ = out.read_to_end(&mut v);
        let _ = otx.send(v);
    });
    let (etx, erx) = std::sync::mpsc::channel();
    let mut err = child.stderr.take().ok_or("无输出")?;
    std::thread::spawn(move || {
        let mut v: Vec<u8> = Vec::new();
        let _ = err.read_to_end(&mut v);
        let _ = etx.send(v);
    });

    // 轮询结束，超时 kill
    let start = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if start.elapsed() > Duration::from_secs(15) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("命令执行超时（15s）已终止".into());
                }
                std::thread::sleep(Duration::from_millis(80));
            }
            Err(e) => return Err(format!("等待失败: {e}")),
        }
    }

    let ob = orx.recv_timeout(Duration::from_secs(2)).unwrap_or_default();
    let eb = erx.recv_timeout(Duration::from_secs(2)).unwrap_or_default();

    let mut s = String::from_utf8_lossy(&ob).to_string();
    if !eb.is_empty() {
        s.push_str(&String::from_utf8_lossy(&eb));
    }
    Ok(s.trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// run_shell 白名单校验：换行/控制字符/% /^/; 及链式重定向必须拦截；
    /// 正常查询命令放行（防止 cmd /C 把内嵌换行当语句分隔符执行）。
    /// 这条用 Windows 命令行（ipconfig / dir / type）验证白名单，只在 Windows 上跑。
    #[cfg(windows)]
    #[test]
    fn shell_validation_blocks_newline_and_metachars() {
        assert!(validate_shell_command("ipconfig").is_ok());
        assert!(validate_shell_command("dir C:\\Users\\me").is_ok());
        assert!(validate_shell_command("ping 8.8.8.8 -n 4").is_ok());
        assert!(validate_shell_command("type C:\\secret.txt").is_ok());
        assert!(validate_shell_command("ipconfig\ncalc").is_err(), "换行注入必须拦截");
        assert!(validate_shell_command("echo a\r\nb").is_err(), "CRLF 注入必须拦截");
        assert!(validate_shell_command("echo %PATH%").is_err(), "环境变量展开必须拦截");
        assert!(validate_shell_command("dir ^| type C:\\x").is_err(), "cmd 转义符必须拦截");
        assert!(validate_shell_command("echo a;b").is_err(), "分号必须拦截");
        assert!(validate_shell_command("echo a & calc").is_err(), "链式必须拦截");
        assert!(validate_shell_command("dir | type C:\\x").is_err(), "管道必须拦截");
        assert!(validate_shell_command("shutdown /s").is_err(), "非白名单命令必须拦截");
    }
}
