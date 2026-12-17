//! A small client for Ollama's local HTTP API: chat (with JSON output) and embeddings.

use crate::error::Result;
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Clone)]
pub struct Ollama {
    http: reqwest::Client,
    base: String,
}

impl Ollama {
    pub fn new(http: reqwest::Client, base: &str) -> Ollama {
        Ollama { http, base: base.trim_end_matches('/').to_string() }
    }

    pub async fn models(&self) -> Result<Vec<String>> {
        let v: Value = self
            .http
            .get(format!("{}/api/tags", self.base))
            .timeout(Duration::from_secs(3))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(v["models"]
            .as_array()
            .map(|a| a.iter().filter_map(|m| m["name"].as_str().map(str::to_string)).collect())
            .unwrap_or_default())
    }

    /// Asks the model for JSON matching `schema` (Ollama structured outputs).
    pub async fn chat_json(&self, model: &str, system: &str, user: &str, schema: Value) -> Result<Value> {
        let body = json!({
            "model": model,
            "stream": false,
            "format": schema,
            "options": { "temperature": 0.1 },
            "messages": [
                { "role": "system", "content": system },
                { "role": "user", "content": user }
            ]
        });
        let v = self.post_chat(body).await?;
        let content = v["message"]["content"].as_str().unwrap_or("{}");
        Ok(serde_json::from_str(content)?)
    }

    /// Plain Markdown output.
    pub async fn chat_text(&self, model: &str, system: &str, user: &str) -> Result<String> {
        let body = json!({
            "model": model,
            "stream": false,
            "options": { "temperature": 0.3 },
            "messages": [
                { "role": "system", "content": system },
                { "role": "user", "content": user }
            ]
        });
        let v = self.post_chat(body).await?;
        Ok(v["message"]["content"].as_str().unwrap_or_default().trim().to_string())
    }

    async fn post_chat(&self, body: Value) -> Result<Value> {
        let resp = self
            .http
            .post(format!("{}/api/chat", self.base))
            .timeout(Duration::from_secs(300))
            .json(&body)
            .send()
            .await?;
        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            crate::bail!("Ollama said {status}: {text}");
        }
        Ok(resp.json().await?)
    }

    pub async fn embed(&self, model: &str, text: &str) -> Result<Vec<f32>> {
        let v: Value = self
            .http
            .post(format!("{}/api/embed", self.base))
            .timeout(Duration::from_secs(120))
            .json(&json!({ "model": model, "input": text }))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let first = v["embeddings"][0].as_array().ok_or_else(|| crate::error::Error::msg("no embedding returned"))?;
        Ok(first.iter().filter_map(|x| x.as_f64()).map(|x| x as f32).collect())
    }
}
