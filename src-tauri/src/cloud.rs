//! Online models for the Gardener: Claude (Anthropic's API), ChatGPT
//! (OpenAI's API), or any server with an OpenAI-style API (LM Studio,
//! OpenRouter, Gemini…). Keys live in the Keychain; see `secrets.rs`.

use crate::error::Result;
use serde_json::{json, Value};
use std::time::Duration;

const ANTHROPIC_URL: &str = "https://api.anthropic.com";
const ANTHROPIC_VERSION: &str = "2026-10-21";
const OPENAI_URL: &str = "https://api.openai.com/v1";
/// Claude models that can hand a declined request to another model.
const FALLBACK_MODELS: [&str; 5] = ["claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5"];

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Kind {
    Anthropic,
    /// OpenAI itself, or another server speaking its API.
    OpenAi,
}

#[derive(Clone)]
pub struct Cloud {
    pub kind: Kind,
    base: String,
    key: String,
    /// "Claude", "ChatGPT" or the server's address, for messages.
    pub name: String,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct CloudModel {
    pub id: String,
    pub name: String,
}

impl Cloud {
    /// The client for a provider named in Settings; `key` overrides the
    /// Keychain (for trying a key before saving it).
    pub fn for_provider(provider: &str, compatible_url: &str, key: Option<String>) -> Option<Cloud> {
        let (kind, base, secret, name) = match provider {
            "anthropic" => (Kind::Anthropic, ANTHROPIC_URL.to_string(), "anthropic_api_key", "Claude".to_string()),
            "openai" => (Kind::OpenAi, OPENAI_URL.to_string(), "openai_api_key", "ChatGPT".to_string()),
            "compatible" => (Kind::OpenAi, compatible_url.trim().trim_end_matches('/').to_string(), "compatible_api_key", compatible_url.trim().to_string()),
            _ => return None,
        };
        let key = key.filter(|k| !k.trim().is_empty()).or_else(|| crate::secrets::get(secret)).unwrap_or_default();
        Some(Cloud { kind, base, key: key.trim().to_string(), name })
    }

    /// What's missing before this can answer, if anything.
    pub fn missing(&self, model: &str) -> Option<String> {
        if self.base.is_empty() {
            return Some("Add the server's address in Settings.".into());
        }
        if self.key.is_empty() && self.kind == Kind::Anthropic || self.key.is_empty() && self.base == OPENAI_URL {
            return Some(format!("Add your {} API key in Settings.", self.name));
        }
        if model.trim().is_empty() {
            return Some(format!("Pick a {} model in Settings.", self.name));
        }
        None
    }

    fn request(&self, http: &reqwest::Client, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        let r = http.request(method, format!("{}{path}", self.base));
        match self.kind {
            Kind::Anthropic => r.header("x-api-key", &self.key).header("anthropic-version", ANTHROPIC_VERSION),
            Kind::OpenAi if self.key.is_empty() => r,
            Kind::OpenAi => r.bearer_auth(&self.key),
        }
    }

    /// The models this account can use, for the Almanac's dropdown.
    pub async fn models(&self, http: &reqwest::Client) -> Result<Vec<CloudModel>> {
        let path = if self.kind == Kind::Anthropic { "/v1/models?limit=100" } else { "/models" };
        let resp = self.request(http, reqwest::Method::GET, path).timeout(Duration::from_secs(15)).send().await.map_err(|e| self.reach_error(e))?;
        let v = self.read(resp).await?;
        let mut out: Vec<CloudModel> = v["data"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|m| {
                let id = m["id"].as_str()?.to_string();
                let name = m["display_name"].as_str().or(m["name"].as_str()).unwrap_or(&id).to_string();
                Some(CloudModel { id, name })
            })
            // OpenAI lists image, speech and embedding models too.
            .filter(|m| !["embed", "tts", "whisper", "dall-e", "moderation", "image", "audio", "realtime", "transcribe", "search", "davinci", "babbage"].iter().any(|x| m.id.contains(x)))
            .collect();
        if self.kind == Kind::OpenAi {
            out.sort_by(|a, b| a.id.cmp(&b.id));
        }
        Ok(out)
    }

    /// One answer: JSON matching `schema` when given, otherwise text.
    pub async fn chat(&self, http: &reqwest::Client, model: &str, system: &str, user: &str, schema: Option<&Value>) -> Result<String> {
        if let Some(why) = self.missing(model) {
            crate::bail!("{why}");
        }
        match self.send(http, model, system, user, schema, None).await {
            // Some servers and models can't hold to a schema: ask in words instead.
            Err(e) if schema.is_some() && e.to_string().contains("(400") => {
                let system = format!("{system}\n\nReply with JSON only, no prose, matching this JSON schema:\n{}", schema.map(Value::to_string).unwrap_or_default());
                self.send(http, model, &system, user, None, None).await
            }
            other => other,
        }
    }

    /// A question about a picture (`mime`, base64 `data`), answered in words.
    pub async fn see(&self, http: &reqwest::Client, model: &str, system: &str, prompt: &str, mime: &str, data: &str) -> Result<String> {
        if let Some(why) = self.missing(model) {
            crate::bail!("{why}");
        }
        self.send(http, model, system, prompt, None, Some((mime, data))).await
    }

    /// Speech to text, for OpenAI-style services. Claude's API has none.
    pub async fn transcribe(&self, http: &reqwest::Client, model: &str, wav: Vec<u8>) -> Result<String> {
        if self.kind != Kind::OpenAi {
            crate::bail!("{} can't turn speech into text.", self.name);
        }
        let model = if model.trim().is_empty() { "whisper-1" } else { model.trim() };
        if let Some(why) = self.missing(model) {
            crate::bail!("{why}");
        }
        let file = reqwest::multipart::Part::bytes(wav).file_name("audio.wav").mime_str("audio/wav")?;
        let form = reqwest::multipart::Form::new().text("model", model.to_string()).text("response_format", "json").part("file", file);
        let path = if self.base.ends_with("/v1") || self.base.contains("/openai") { "/audio/transcriptions" } else { "/v1/audio/transcriptions" };
        let resp = self.request(http, reqwest::Method::POST, path).timeout(Duration::from_secs(60)).multipart(form).send().await.map_err(|e| self.reach_error(e))?;
        Ok(self.read(resp).await?["text"].as_str().unwrap_or("").trim().to_string())
    }

    async fn send(&self, http: &reqwest::Client, model: &str, system: &str, user: &str, schema: Option<&Value>, image: Option<(&str, &str)>) -> Result<String> {
        // A picture goes before the words about it.
        let content = |text: Value| match (self.kind, image) {
            (_, None) => text,
            (Kind::Anthropic, Some((mime, data))) => json!([{ "type": "image", "source": { "type": "base64", "media_type": mime, "data": data } }, { "type": "text", "text": text }]),
            (Kind::OpenAi, Some((mime, data))) => json!([{ "type": "image_url", "image_url": { "url": format!("data:{mime};base64,{data}") } }, { "type": "text", "text": text }]),
        };
        let (path, mut body) = match self.kind {
            Kind::Anthropic => (
                "/v1/messages",
                json!({ "model": model, "max_tokens": 16000, "system": system, "messages": [{ "role": "user", "content": content(json!(user)) }] }),
            ),
            Kind::OpenAi => (
                if self.base == OPENAI_URL || self.base.ends_with("/v1") || self.base.contains("/openai") { "/chat/completions" } else { "/v1/chat/completions" },
                json!({ "model": model, "messages": [{ "role": "system", "content": system }, { "role": "user", "content": content(json!(user)) }] }),
            ),
        };
        let mut req = self.request(http, reqwest::Method::POST, path).timeout(Duration::from_secs(300));
        match (self.kind, schema) {
            (Kind::Anthropic, Some(s)) => body["output_config"] = json!({ "format": { "type": "json_schema", "schema": closed(s) } }),
            (Kind::OpenAi, Some(s)) => body["response_format"] = json!({ "type": "json_schema", "json_schema": { "name": "answer", "schema": s, "strict": false } }),
            _ => {}
        }
        // On a declined request, Claude hands it to a model that can answer.
        if self.kind == Kind::Anthropic && FALLBACK_MODELS.contains(&model) {
            body["fallbacks"] = json!("default");
            req = req.header("anthropic-beta", "server-side-fallback-2026-07-01");
        }
        let resp = req.json(&body).send().await.map_err(|e| {
            if e.is_timeout() { crate::error::Error::msg(format!("{model} took over 5 minutes to answer.")) } else { self.reach_error(e) }
        })?;
        let v = self.read(resp).await?;
        match self.kind {
            Kind::Anthropic => {
                if v["stop_reason"] == "refusal" {
                    crate::bail!("{} declined to answer this one.", self.name);
                }
                Ok(v["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str()).collect::<Vec<_>>().join(""))
            }
            Kind::OpenAi => Ok(v["choices"][0]["message"]["content"].as_str().unwrap_or_default().to_string()),
        }
    }

    fn reach_error(&self, e: reqwest::Error) -> crate::error::Error {
        crate::error::Error::msg(if e.is_connect() { format!("Couldn't reach {}. Check your internet connection.", self.name) } else { format!("{}: {e}", self.name) })
    }

    async fn read(&self, resp: reqwest::Response) -> Result<Value> {
        let status = resp.status();
        if status.is_success() {
            return Ok(resp.json().await?);
        }
        let text = resp.text().await.unwrap_or_default();
        let detail = serde_json::from_str::<Value>(&text).ok().and_then(|v| v["error"]["message"].as_str().map(str::to_string)).unwrap_or(text);
        match status.as_u16() {
            401 | 403 => crate::bail!("{} didn't accept the API key ({status}). Check it in Settings.", self.name),
            429 => crate::bail!("{} says you're over your limit or out of credit (429): {detail}", self.name),
            code => crate::bail!("{} said ({code}): {detail}", self.name),
        }
    }
}

/// Claude's structured outputs need every object closed to extra fields.
fn closed(schema: &Value) -> Value {
    match schema {
        Value::Object(o) => {
            let mut o: serde_json::Map<String, Value> = o.iter().map(|(k, v)| (k.clone(), closed(v))).collect();
            if o.get("type") == Some(&json!("object")) && !o.contains_key("additionalProperties") {
                o.insert("additionalProperties".into(), json!(false));
            }
            Value::Object(o)
        }
        Value::Array(a) => Value::Array(a.iter().map(closed).collect()),
        other => other.clone(),
    }
}

/// JSON from an answer that may have wrapped it in a fence or a sentence.
pub fn json_in(answer: &str) -> Result<Value> {
    let t = answer.trim();
    if let Ok(v) = serde_json::from_str(t) {
        return Ok(v);
    }
    let (start, end) = (t.find(['{', '[']), t.rfind(['}', ']']));
    match (start, end) {
        (Some(s), Some(e)) if e > s => Ok(serde_json::from_str(&t[s..=e])?),
        _ => crate::bail!("The answer wasn't JSON"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schemas_are_closed_and_json_is_found() {
        let s = closed(&json!({ "type": "object", "properties": { "a": { "type": "array", "items": { "type": "object", "properties": {} } } } }));
        assert_eq!(s["additionalProperties"], json!(false));
        assert_eq!(s["properties"]["a"]["items"]["additionalProperties"], json!(false));
        assert_eq!(json_in("Here you go:\n```json\n{\"x\": 1}\n```").unwrap()["x"], json!(1));
    }

    #[test]
    fn keys_and_models_are_needed() {
        let c = Cloud { kind: Kind::Anthropic, base: ANTHROPIC_URL.into(), key: String::new(), name: "Claude".into() };
        assert!(c.missing("claude-opus-5-5").unwrap().contains("API key"));
        let local = Cloud { kind: Kind::OpenAi, base: "http://localhost:1234/v1".into(), key: String::new(), name: "x".into() };
        assert!(local.missing("qwen").is_none(), "a local server needs no key");
        assert!(local.missing("").unwrap().contains("Pick"));
    }
}
