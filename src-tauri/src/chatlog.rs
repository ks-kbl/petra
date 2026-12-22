//! 聊天记录持久化：按天分片读写、旧单文件迁移与清理、跨分片搜索。

use tauri::{AppHandle, Manager};
use crate::assistant_memory;

/// 旧版单文件聊天历史：app_data_dir/chat-history.json
/// 现在只用于「迁移来源」，读写都走 chat_history_dir 里的按天分片。
pub(crate) fn chat_history_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("chat-history.json"))
}

/// 聊天历史目录：app_data_dir/chat-history/，一天一个文件（YYYY-MM-DD.json）。
///
/// 为什么按天分片：以前是**一个文件装全部历史、每发一条消息整份重写**，
/// 聊得越久文件越大、每次保存越慢，控制面板也要整份读进来才能显示一天。
/// 分片之后每轮只重写当天那份（几十 KB），老文件不再被触碰。
pub(crate) fn chat_history_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let dir = dir.join("chat-history");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// 一条消息归属哪一天：优先用 ts（毫秒），没有 ts 的旧消息统一进 "legacy"。
///
/// 注意：分片只是**存储**用的边界（按 UTC 日切），界面上的"哪一天"由前端按本地时区
/// 用 ts 自己算 —— 所以分片日期和界面上的日期不必严格一致，绝不影响显示。
fn chat_day_key(msg: &serde_json::Value) -> String {
    let ts = msg.get("ts").and_then(|v| v.as_i64()).unwrap_or(0);
    if ts <= 0 {
        return "legacy".to_string();
    }
    let days_since_epoch = (ts / 1000) / 86_400;
    let (y, m, d) = civil_from_days(days_since_epoch);
    format!("{y:04}-{m:02}-{d:02}")
}

/// 从"1970-01-01 起的天数"换算成公历年月日（Howard Hinnant 的算法，纯算术不引依赖）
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

static CHAT_HISTORY_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn parse_chat_archive(raw: &str) -> Result<Vec<serde_json::Value>, String> {
    let messages: Vec<serde_json::Value> = serde_json::from_str(raw)
        .map_err(|e| format!("聊天历史格式无效，原文件未更改：{e}"))?;
    if messages.iter().any(|m| !matches!(m.get("role").and_then(|r| r.as_str()), Some("user" | "assistant" | "system" | "tool"))) {
        return Err("聊天历史包含无效消息，原文件未更改".into());
    }
    Ok(messages)
}

fn write_chat_shard(path: &std::path::Path, text: &str) -> Result<(), String> {
    use std::io::Write;
    let temp = path.with_extension("json.tmp");
    let result = (|| -> std::io::Result<()> {
        let mut file = std::fs::File::create(&temp)?;
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&temp, path)
    })();
    if result.is_err() { let _ = std::fs::remove_file(&temp); }
    result.map_err(|e| format!("保存聊天历史失败：{e}"))
}

#[cfg(test)]
mod chat_archive_tests {
    use super::*;

    #[test]
    fn invalid_snapshots_are_not_empty_archives() {
        for bad in ["", "{", "{}", "[null]", "[{\"role\":\"unknown\"}]"] {
            assert!(parse_chat_archive(bad).is_err());
        }
        assert!(parse_chat_archive("[]").unwrap().is_empty());
        assert_eq!(parse_chat_archive(r#"[{"role":"user","content":"你好"}]"#).unwrap().len(), 1);
    }
}

/// 把旧版单文件历史迁移成按天分片（只在旧文件存在时做一次）
fn migrate_legacy_chat_history(app: &AppHandle) -> Result<(), String> {
    let legacy = chat_history_path(app)?;
    if !legacy.exists() {
        return Ok(());
    }
    let raw = std::fs::read_to_string(&legacy).map_err(|e| e.to_string())?;
    let msgs = parse_chat_archive(&raw)?;
    let dir = chat_history_dir(app)?;
    let mut buckets: std::collections::BTreeMap<String, Vec<serde_json::Value>> =
        std::collections::BTreeMap::new();
    for m in msgs {
        buckets.entry(chat_day_key(&m)).or_default().push(m);
    }
    for (day, list) in buckets {
        let path = dir.join(format!("{day}.json"));
        // 目标已存在就合并（极少数情况下迁移跑了两遍）
        let mut merged: Vec<serde_json::Value> = if path.exists() {
            parse_chat_archive(&std::fs::read_to_string(&path).map_err(|e| e.to_string())?)?
        } else {
            Vec::new()
        };
        for msg in list { if !merged.contains(&msg) { merged.push(msg); } }
        let text = serde_json::to_string(&merged).map_err(|e| e.to_string())?;
        write_chat_shard(&path, &text)?;
    }
    // 迁移完改名留档，避免下次又迁一遍；出问题也能人工找回
    let backup = legacy.with_extension("json.bak");
    std::fs::rename(&legacy, &backup).map_err(|e| e.to_string())?;
    Ok(())
}

/// 读取全部聊天历史（按日期升序拼接）。面板和前端都用它。
pub(crate) fn read_chat_history_all(app: &AppHandle) -> Result<Vec<serde_json::Value>, String> {
    let _guard = CHAT_HISTORY_LOCK.lock().map_err(|_| "聊天历史暂不可用")?;
    migrate_legacy_chat_history(app)?;
    let dir = chat_history_dir(app)?;
    let mut days: Vec<std::path::PathBuf> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().map(|x| x == "json").unwrap_or(false))
        .collect();
    days.sort();
    let mut out: Vec<serde_json::Value> = Vec::new();
    for p in days {
        if let Ok(raw) = std::fs::read_to_string(&p) {
            if let Ok(list) = serde_json::from_str::<Vec<serde_json::Value>>(&raw) {
                out.extend(list);
            }
        }
    }
    Ok(out)
}

/// 保存聊天历史（前端传入整份 JSON）：按 ts 拆成每天一个文件写回。
#[tauri::command]
pub fn save_chat_history(app: AppHandle, content: String) -> Result<(), String> {
    let msgs = parse_chat_archive(&content)?;
    // 空快照不是清空指令，也不触发迁移。
    if msgs.is_empty() { return Ok(()); }
    let _guard = CHAT_HISTORY_LOCK.lock().map_err(|_| "聊天历史暂不可用")?;
    migrate_legacy_chat_history(&app)?;
    let dir = chat_history_dir(&app)?;
    let mut buckets = std::collections::BTreeMap::<String, Vec<serde_json::Value>>::new();
    for m in msgs { buckets.entry(chat_day_key(&m)).or_default().push(m); }
    // 先验证将要覆盖的文件，损坏的分片不能被新内容盖掉。
    for day in buckets.keys() {
        let path = dir.join(format!("{day}.json"));
        if path.exists() { parse_chat_archive(&std::fs::read_to_string(path).map_err(|e| e.to_string())?)?; }
    }
    for (day, list) in buckets {
        let text = serde_json::to_string(&list).map_err(|e| e.to_string())?;
        write_chat_shard(&dir.join(format!("{day}.json")), &text)?;
    }
    Ok(())
}

#[tauri::command]
pub fn clear_chat_history(app: AppHandle) -> Result<(), String> {
    let _guard = CHAT_HISTORY_LOCK.lock().map_err(|_| "聊天历史暂不可用")?;
    assistant_memory::clear_inbox(&app)?;
    let dir = chat_history_dir(&app)?;
    let legacy = chat_history_path(&app)?;
    for path in [legacy.with_extension("json.bak"), legacy] {
        if path.exists() { std::fs::remove_file(path).map_err(|e| e.to_string())?; }
    }
    for entry in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.is_file() && (path.extension().is_some_and(|e| e == "json") || path.to_string_lossy().ends_with(".json.tmp")) {
            std::fs::remove_file(path).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// 读取聊天历史；没有任何记录时返回空字符串（首次运行）。
#[tauri::command]
pub fn load_chat_history(app: AppHandle) -> Result<String, String> {
    let all = read_chat_history_all(&app)?;
    if all.is_empty() {
        return Ok(String::new());
    }
    serde_json::to_string(&all).map_err(|e| e.to_string())
}

/// 把字符串切成"去掉空白/标点后的字符二元组"，用于中文模糊搜索。
fn search_bigrams(text: &str) -> Vec<String> {
    let chars: Vec<char> = text.chars().filter(|c| c.is_alphanumeric()).collect();
    chars.windows(2).map(|w| w.iter().collect::<String>()).collect()
}

/// 搜索完整聊天历史（跨所有按天分片）。
///
/// 模型只拿到最近窗口 + 摘要，旧对话需要能主动检索。这里按关键词/中文二元组
/// 匹配，并返回命中消息前后各一条做上下文；结果由前端当 tool 消息喂给模型。
#[tauri::command]
pub fn search_chat_history(
    app: AppHandle,
    query: String,
    days: Option<u32>,
    limit: Option<u32>,
) -> Result<String, String> {
    use chrono::TimeZone;
    let all = read_chat_history_all(&app)?;
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Ok("检索词为空。".to_string());
    }
    let max = limit.unwrap_or(5).clamp(1, 10) as usize;
    let now_ms = chrono::Local::now().timestamp_millis();
    let cutoff = days.unwrap_or(30) as i64 * 24 * 60 * 60 * 1000;
    let terms: Vec<String> = q.split_whitespace().map(|x| x.to_string()).collect();
    let query_bigrams = search_bigrams(&q);

    let mut hits: Vec<(i32, usize)> = Vec::new();
    for (i, m) in all.iter().enumerate() {
        let role = m.get("role").and_then(|v| v.as_str()).unwrap_or("");
        if role != "user" && role != "assistant" {
            continue;
        }
        let ts = m.get("ts").and_then(|v| v.as_i64()).unwrap_or(0);
        if cutoff > 0 && ts > 0 && now_ms - ts > cutoff {
            continue;
        }
        let content = m.get("content").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
        if content.trim().is_empty() {
            continue;
        }
        let cleaned = content
            .chars()
            .filter(|c| c.is_alphanumeric())
            .collect::<String>();
        let mut score = 0i32;
        if cleaned.contains(&q) {
            score += 60;
        }
        for term in &terms {
            let t = term.chars().filter(|c| c.is_alphanumeric()).collect::<String>();
            if !t.is_empty() && cleaned.contains(&t) {
                score += 12;
            }
        }
        for bg in &query_bigrams {
            if cleaned.contains(bg) {
                score += 3;
            }
        }
        if score <= 0 {
            continue;
        }
        if role == "user" {
            score += 2;
        }
        hits.push((score, i));
    }
    hits.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| {
        let ta = all[a.1].get("ts").and_then(|v| v.as_i64()).unwrap_or(0);
        let tb = all[b.1].get("ts").and_then(|v| v.as_i64()).unwrap_or(0);
        tb.cmp(&ta)
    }));
    hits.truncate(max);
    if hits.is_empty() {
        return Ok(format!("没有找到和「{}」相关的旧对话。", query.trim()));
    }

    let mut out = String::new();
    out.push_str(&format!("找到 {} 条和「{}」相关的旧对话：\n", hits.len(), query.trim()));
    for (n, (_score, idx)) in hits.iter().enumerate() {
        // 命中消息前后各带一条普通对话，避免模型只看到半句话
        let start = idx.saturating_sub(1);
        let end = (*idx + 2).min(all.len());
        out.push_str(&format!("\n{}. ", n + 1));
        let mut first = true;
        for j in start..end {
            let m = &all[j];
            let role = m.get("role").and_then(|v| v.as_str()).unwrap_or("");
            if role != "user" && role != "assistant" {
                continue;
            }
            let ts = m.get("ts").and_then(|v| v.as_i64()).unwrap_or(0);
            let time = if ts > 0 {
                chrono::Local
                    .timestamp_millis_opt(ts)
                    .single()
                    .map(|d| d.format("%Y-%m-%d %H:%M").to_string())
                    .unwrap_or_else(|| "较早".to_string())
            } else {
                "较早".to_string()
            };
            let content = m.get("content").and_then(|v| v.as_str()).unwrap_or("");
            let text: String = content.chars().take(500).collect();
            if first {
                out.push_str(&format!("[{}]\n", time));
                first = false;
            }
            out.push_str(&format!("{}：{}\n", if role == "user" { "用户" } else { "助理" }, text));
        }
    }
    Ok(out)
}
