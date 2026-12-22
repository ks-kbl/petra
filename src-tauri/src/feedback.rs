//! 反馈：组织反馈文本（用户描述 + 环境信息 + 本次启动日志），发飞书群 / 导出桌面。

use tauri::AppHandle;
use crate::{collect_env_info, collect_session_log, log_error, log_line};

/// 轻量混淆解密：XOR + 位置偏移（非密码学强度，仅防止明文散落在二进制/源码中）。
const SMTP_KEY: &[u8] = b"p3t_smtp_aozora_2026";
fn xdecrypt(cipher: &[u8]) -> String {
    let bytes: Vec<u8> = cipher
        .iter()
        .enumerate()
        .map(|(i, b)| b ^ SMTP_KEY[i % SMTP_KEY.len()] ^ (i as u8 & 0xFF))
        .collect();
    String::from_utf8_lossy(&bytes).into_owned()
}

/// SMTP 反馈配置：敏感字段（授权码/邮箱）以加密字节内嵌，运行时解密。
/// 加密生成方式见 scripts/enc-smtp.py（更新配置后需重新生成密文）。
struct SmtpConfig {
    smtp_server: String,
    port: u16,
    username: String,
    auth_code: String,
    to_email: String,
    /// 第二个收件人（可选，留空则只发 to_email）。
    /// 放在 Bcc：两个收件人互相看不到对方地址，回复也各回各的。
    to_email2: String,
}

impl SmtpConfig {
    fn load() -> Self {
        Self {
            smtp_server: xdecrypt(&[
                3, 95, 2, 44, 89, 89, 68, 68, 121, 11, 10, 28,
            ]),
            port: 465,
            username: xdecrypt(&[
                7, 71, 27, 53, 2, 91, 74, 70, 23, 89, 83, 66, 77, 28, 0, 61,
            ]),
            auth_code: xdecrypt(&[
                33, 122, 28, 63, 17, 11, 69, 59, 38, 49, 15, 21,
                9, 29, 1, 26,
            ]),
            to_email: xdecrypt(&[
                65, 10, 69, 110, 65, 91, 65, 71, 103, 94, 37, 0, 18, 81, 12, 63, 79,
            ]),
            // 第二个收件人（走 Bcc，两个收件人互相看不到）：
            // 用 scripts/enc-smtp.py --to2 <地址> 重新生成密文
            to_email2: xdecrypt(&[
                42, 69, 28, 111, 68, 94, 64, 66, 102, 94, 87, 67,
                85, 63, 0, 37, 86, 77, 79, 74, 15, 8, 1, 39,
                6,
            ]),
        }
    }
}

impl SmtpConfig {
    /// 去掉空值后的实际收件人（最多两个）
    fn recipients(&self) -> Vec<String> {
        [self.to_email.trim(), self.to_email2.trim()]
            .into_iter()
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .collect()
    }
}

/// 组装反馈邮件。抽成独立函数，方便单测「两个收件人是否都进了信封」。
fn build_feedback_email(cfg: &SmtpConfig, subject: String, body: String) -> Result<lettre::Message, String> {
    use lettre::message::Mailbox;
    use lettre::Message;

    let parse = |addr: &str| {
        addr.parse::<Mailbox>()
            .map_err(|e| format!("收件邮箱无效（{addr}）：{e}"))
    };
    let recipients = cfg.recipients();
    let (first, rest) = recipients.split_first().ok_or("没有配置收件邮箱")?;

    // lettre 的 .to() / .bcc() 是"有则追加"（MessageBuilder::mailbox → join_mailboxes），
    // 所以连续调用就能把多个收件人都放进信封；第一个进 To，其余走 Bcc（互相看不到地址）。
    let mut builder = Message::builder()
        .from(
            format!("<{}>", cfg.username)
                .parse::<Mailbox>()
                .map_err(|e| format!("发件邮箱无效（{}）：{e}", cfg.username))?,
        )
        .to(parse(first)?)
        .subject(subject);
    for addr in rest {
        builder = builder.bcc(parse(addr)?);
    }
    builder.body(body).map_err(|e| e.to_string())
}

/// 组织一份反馈文本（用户描述 + 环境信息 + 本次启动日志）。
/// 邮件发送、桌面导出、前端「复制」都用它，保证三处内容一致。
pub(crate) fn compose_feedback_text(app: &AppHandle, message: &str) -> String {
    let msg = message.trim();
    format!(
        "用户反馈：\n{}\n\n{}\n=== 本次启动日志 ===\n{}",
        if msg.is_empty() { "（未填写问题描述）" } else { msg },
        collect_env_info(app),
        collect_session_log(),
    )
}

/// 把 SMTP 原始错误翻译成用户能看懂、能行动的一句话。
fn describe_smtp_error(raw: &str) -> String {
    let lower = raw.to_lowercase();
    // 163/QQ 邮箱的"授权码"会被重置或过期，服务器回 535 —— 这是最常见的失效原因
    if raw.contains("535") || lower.contains("authentication") {
        "邮箱授权码失效（服务器拒绝认证），已改用桌面文件导出".into()
    } else if lower.contains("timeout") || lower.contains("timed out") || lower.contains("connect") {
        "连不上邮件服务器（网络或代理问题），已改用桌面文件导出".into()
    } else {
        format!("发送失败: {raw}")
    }
}

/// 反馈文本（前端「复制」用，不写文件、不发邮件）
#[tauri::command]
pub fn feedback_text(app: AppHandle, message: String) -> String {
    compose_feedback_text(&app, &message)
}

/// 飞书自定义机器人：用户反馈直接推送到 QQ 群对应讨论群。
const FEISHU_WEBHOOK: &str = "https://open.feishu.cn/open-apis/bot/v2/hook/4443ab4f-eb1a-4ba8-a007-ad9905698482";
const FEISHU_SECRET: &str = "hTBaQ11bX5YqSU8G0L6wXb";

/// 发送反馈：用户问题描述 + 环境信息 + 本次启动日志，通过飞书自定义机器人推送到群里。
#[tauri::command]
pub async fn send_feedback(app: AppHandle, message: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        use hmac::{Hmac, Mac};
        use sha2::Sha256;
        use base64::Engine;
        type HmacSha256 = Hmac<Sha256>;

        let body = compose_feedback_text(&app, &message);
        let timestamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs().to_string())
            .unwrap_or_default();

        // 飞书机器人签名：HMAC-SHA256(key="<timestamp>\n<secret>", msg=空) → base64
        let string_to_sign = format!("{timestamp}\n{FEISHU_SECRET}");
        let mut mac = HmacSha256::new_from_slice(string_to_sign.as_bytes())
            .map_err(|e| format!("签名初始化失败: {e}"))?;
        let sign = base64::engine::general_purpose::STANDARD.encode(mac.finalize().into_bytes());

        let payload = serde_json::json!({
            "timestamp": timestamp,
            "sign": sign,
            "msg_type": "text",
            "content": { "text": body }
        });

        let client = reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .build()
            .map_err(|e| format!("HTTP 客户端失败: {e}"))?;

        log_line("send_feedback: 推送飞书群…");
        let resp = client
            .post(FEISHU_WEBHOOK)
            .json(&payload)
            .send()
            .map_err(|e| format!("连不上飞书: {e}"))?;
        let status = resp.status();
        let text = resp.text().unwrap_or_default();
        if status.is_success() && text.contains("\"code\":0") {
            log_line("send_feedback: 飞书已投递");
            Ok("反馈已发送，感谢！".into())
        } else {
            log_error(&format!("send_feedback 飞书失败: {status} {text}"));
            Err(format!("发送失败: {text}"))
        }
    })
    .await
    .map_err(|e| format!("后台任务失败: {e}"))?
}

#[cfg(test)]
mod smtp_tests {
    use super::*;

    fn cfg_with(to_email: &str, to_email2: &str) -> SmtpConfig {
        SmtpConfig {
            smtp_server: "smtp.example.com".into(),
            port: 465,
            username: "sender@example.com".into(),
            auth_code: "code".into(),
            to_email: to_email.into(),
            to_email2: to_email2.into(),
        }
    }

    #[test]
    fn single_recipient_goes_into_envelope() {
        let cfg = cfg_with("a@example.com", "");
        let mail = build_feedback_email(&cfg, "s".into(), "b".into()).expect("应能组装");
        let env = mail.envelope();
        assert_eq!(env.to().len(), 1, "只配一个收件人时信封里应只有他");
        assert_eq!(env.to()[0].to_string(), "a@example.com");
        // 空白的第二收件人不能被当成有效地址
        let cfg2 = cfg_with("a@example.com", "   ");
        let mail2 = build_feedback_email(&cfg2, "s".into(), "b".into()).expect("应能组装");
        assert_eq!(mail2.envelope().to().len(), 1);
    }

    #[test]
    fn second_recipient_gets_a_copy_but_is_hidden() {
        let cfg = cfg_with("a@example.com", "b@example.com");
        let mail = build_feedback_email(&cfg, "标题".into(), "正文".into()).expect("应能组装");
        // 信封（= SMTP 的 RCPT TO 列表）里两个人都要有，否则第二个人收不到
        let env = mail.envelope();
        let tos: Vec<String> = env.to().iter().map(|a| a.to_string()).collect();
        assert_eq!(tos.len(), 2, "两个收件人都必须进信封：{tos:?}");
        assert!(tos.contains(&"a@example.com".to_string()));
        assert!(tos.contains(&"b@example.com".to_string()));
        // 但 Bcc 不会出现在正文头里：收件人互相看不到对方地址
        let raw = String::from_utf8_lossy(&mail.formatted()).to_string();
        assert!(raw.contains("a@example.com"), "To 头应保留第一个收件人");
        assert!(!raw.contains("b@example.com"), "Bcc 不应出现在邮件头里");
    }

    #[test]
    fn invalid_recipient_reports_which_one() {
        let cfg = cfg_with("不是邮箱", "");
        let err = build_feedback_email(&cfg, "s".into(), "b".into()).expect_err("应报错");
        assert!(err.contains("不是邮箱"), "错误信息要指出是哪个地址：{err}");
    }

    #[test]
    fn no_recipient_is_an_error() {
        let cfg = cfg_with("", "");
        assert!(build_feedback_email(&cfg, "s".into(), "b".into()).is_err());
    }
}
