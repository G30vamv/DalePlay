use serde_json::Value;

// The same allowlist runs before transmission and before logging.
pub fn valid(data: &Value) -> bool {
    let Some(fields) = data.as_object() else {
        return false;
    };
    fields.len() == 7
        && matches!(data["version"].as_str(), Some("0.3.1" | "0.3.2" | "0.3.3"))
        && matches!(
            data["site"].as_str(),
            Some(
                "youtube.com"
                    | "disneyplus.com"
                    | "max.com"
                    | "hbomax.com"
                    | "netflix.com"
                    | "primevideo.com"
                    | "crunchyroll.com"
                    | "serieskao.com"
                    | "serieskao.tv"
                    | "twitch.tv"
                    | "vimeo.com"
                    | "demo"
                    | "other"
            )
        )
        && matches!(
            data["browser"].as_str(),
            Some(
                "Brave"
                    | "Chrome"
                    | "Edge"
                    | "Firefox"
                    | "Opera"
                    | "Vivaldi"
                    | "Chromium"
                    | "unknown"
            )
        )
        && matches!(
            data["error"].as_str(),
            Some(
                "drift"
                    | "play"
                    | "pause"
                    | "seek"
                    | "blocked"
                    | "connector"
                    | "disconnect"
                    | "episode"
                    | "latency"
            )
        )
        && data["id"]
            .as_str()
            .is_some_and(|s| s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        && data["drift_ms"]
            .as_i64()
            .is_some_and(|v| (-600000..=600000).contains(&v))
        && fields
            .get("rtt_ms")
            .is_some_and(|v| v.is_null() || v.as_u64().is_some_and(|ms| ms <= 60000))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_unexpected_data() {
        let report = serde_json::json!({"version":"0.3.1","id":"a".repeat(32),"browser":"Brave","site":"demo","error":"seek","drift_ms":2300,"rtt_ms":null});
        assert!(valid(&report));
        let mut current = report.clone();
        current["version"] = "0.3.2".into();
        assert!(valid(&current));
        current["version"] = "0.3.3".into();
        assert!(valid(&current));
        for (field, value) in [
            ("version", "0.3.4"),
            ("site", "https://example.org/private"),
            ("code", "123"),
            ("error", "raw message"),
            ("browser", "user"),
            ("id", "invalid"),
            ("rtt_ms", "100"),
        ] {
            let mut invalid = report.clone();
            invalid[field] = value.into();
            assert!(!valid(&invalid));
        }
    }
}
