use std::time::{SystemTime, UNIX_EPOCH};

fn main() {
    // 面板 HTML / JS 是 include_str! 进来的：改了要让 cargo 重新编译
    println!("cargo:rerun-if-changed=panel/index.html");
    println!("cargo:rerun-if-changed=panel/chatlog-core.cjs");

    // 把"这次编译的时间"钉进二进制：控制面板页脚会显示它。
    // 用处只有一个 —— 用户说"重新跑了还是老样子"时，一眼就能看出跑的是不是新构建。
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    println!("cargo:rustc-env=PANEL_BUILD_STAMP={}", fmt_cst(secs));

    emit_test_manifest();
    tauri_build::build()
}

/// Windows 下 `cargo test` 生成的测试程序不会继承 tauri-build 给主程序嵌的
/// Common-Controls v6 清单。缺少它时，测试程序会加载系统旧版 comctl32.dll，
/// 而它没有 `TaskDialogIndirect` 等 v6 入口，启动即报
/// `STATUS_ENTRYPOINT_NOT_FOUND (0xc0000139)`，一个测试都跑不了。
/// 这里只给测试目标补一份清单，不影响主程序/打包产物。
fn emit_test_manifest() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let out_dir = match std::env::var("OUT_DIR") {
        Ok(v) => v,
        Err(_) => return,
    };
    let manifest_path = std::path::Path::new(&out_dir).join("petra-test.manifest");
    let manifest = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency>
    <dependentAssembly>
      <assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls" version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*" />
    </dependentAssembly>
  </dependency>
</assembly>
"#;
    if std::fs::write(&manifest_path, manifest).is_ok() {
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg=/MANIFESTINPUT:{}",
            manifest_path.display()
        );
        // 主程序由 tauri-build 的 resource.lib 自带清单，link.exe 不要再生成第二份
        println!("cargo:rustc-link-arg-bin=petra=/MANIFEST:NO");
    }
}

/// 秒 → "YYYY-MM-DD HH:MM"（按 UTC+8，够用了；不做时区库依赖）
fn fmt_cst(unix: i64) -> String {
    let secs = unix + 8 * 3600;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}", rem / 3600, (rem % 3600) / 60)
}

fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}
