//! A small client for Ollama's local HTTP API: chat (with JSON output) and
//! embeddings. When the Almanac picks an online provider, chat goes there
//! instead (see `cloud.rs`); embeddings always stay in Ollama.

use crate::error::Result;
use serde_json::{json, Value};
use std::time::Duration;

/// Ollama answers one request at a time; queue ours here so background work
/// (labels, tending) waits its turn instead of timing out in Ollama's queue.
static TURN: std::sync::LazyLock<tokio::sync::Mutex<()>> = std::sync::LazyLock::new(|| tokio::sync::Mutex::new(()));

#[derive(Debug, Clone, serde::Serialize)]
pub struct ModelInfo {
    pub name: String,
    pub size_gb: f64,
    /// "3.2B", "9.7B"…
    pub parameters: String,
    pub family: String,
    /// For finding related notes, not for writing.
    pub embedding: bool,
    /// A reasoning model (Bloom turns its thinking off, for speed).
    pub thinking: bool,
    /// In memory right now.
    pub loaded: bool,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct SpeedTest {
    pub seconds: f64,
    pub load_seconds: f64,
    pub answer: String,
}

/// The words of your private notes, so they can be taken out of anything
/// about to be sent to an online service. Each feature leaves those notes out
/// already; this catches what one forgot.
#[derive(Default, Clone)]
pub struct Hidden {
    notes: Vec<String>,
    parts: Vec<String>,
}

fn bare(s: &str) -> String {
    let t: String = crate::text::plain_text(s).to_lowercase().chars().map(|c| if c.is_alphanumeric() { c } else { ' ' }).collect();
    t.split_whitespace().collect::<Vec<_>>().join(" ")
}

impl Hidden {
    pub fn of(seeds: &[crate::model::Seed], one_on_ones: bool) -> Hidden {
        let mut h = Hidden::default();
        for s in seeds.iter().filter(|s| !crate::app::App::may_go_out(s, one_on_ones)) {
            h.notes.push(bare(&s.body));
            h.parts.extend(std::iter::once(s.title.as_str()).chain(s.body.lines().flat_map(crate::text::sentences)).map(bare).filter(|p| p.split(' ').count() >= 3));
        }
        h
    }

    /// The text without any line that says what a private note says, whole or cut short.
    pub fn scrub(&self, text: &str) -> String {
        if self.notes.is_empty() {
            return text.to_string();
        }
        let secret = |line: &str| {
            let b = bare(line);
            self.parts.iter().any(|p| b.contains(p.as_str()))
                || crate::text::sentences(line).into_iter().map(bare).any(|p| p.split(' ').count() >= 4 && self.notes.iter().any(|n| n.contains(&p)))
        };
        text.lines().map(|l| if secret(l) { "(private)" } else { l }).collect::<Vec<_>>().join("\n")
    }
}

#[derive(Clone)]
pub struct Ollama {
    http: reqwest::Client,
    base: String,
    /// Where chat goes instead, when the Gardener uses an online model.
    cloud: Option<crate::cloud::Cloud>,
    /// What must not go there.
    hidden: Hidden,
}

impl Ollama {
    pub fn new(http: reqwest::Client, base: &str) -> Ollama {
        // "192.168.1.20" is enough: it gets http:// and Ollama's port.
        Ollama { http, base: crate::nearby::address(base), cloud: None, hidden: Hidden::default() }
    }

    pub fn hiding(mut self, hidden: Hidden) -> Ollama {
        self.hidden = hidden;
        self
    }

    pub fn with_cloud(mut self, cloud: Option<crate::cloud::Cloud>) -> Ollama {
        self.cloud = cloud;
        self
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
        if let Some(c) = &self.cloud {
            return crate::cloud::json_in(&c.chat(&self.http, model, system, &self.hidden.scrub(user), Some(&schema)).await?);
        }
        let body = json!({
            "model": model,
            "stream": false,
            "format": schema,
            // Thinking models (Qwen 3.5, DeepSeek-R1…) would otherwise reason
            // at length before every answer: many times slower, same result.
            "think": false,
            "keep_alive": "30m",
            "options": options(0.1, system, user),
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
    /// Prose in Markdown. Small models slip into JSON, so the system prompt
    /// says not to, and any JSON that comes back anyway is turned into
    /// Markdown before anyone sees it.
    pub async fn chat_text(&self, model: &str, system: &str, user: &str) -> Result<String> {
        let system = format!(
            "{}\n\nAnswer in plain Markdown for a person to read: short sentences, a few bullets where they help. Never JSON, never code fences around the answer.",
            system.replace(" Return JSON only.", "")
        );
        if let Some(c) = &self.cloud {
            return Ok(prose(&c.chat(&self.http, model, &system, &self.hidden.scrub(user), None).await?));
        }
        let body = json!({
            "model": model,
            "stream": false,
            "think": false,
            "keep_alive": "30m",
            "options": options(0.3, &system, user),
            "messages": [
                { "role": "system", "content": system },
                { "role": "user", "content": user }
            ]
        });
        let v = self.post_chat(body).await?;
        Ok(prose(v["message"]["content"].as_str().unwrap_or_default()))
    }

    /// Whether `model` can look at pictures. Ollama says so per model; the
    /// online services' current models all can.
    pub async fn can_see(&self, model: &str) -> bool {
        if self.cloud.is_some() {
            return true;
        }
        let shown = self.http.post(format!("{}/api/show", self.base)).timeout(Duration::from_secs(10)).json(&json!({ "model": model })).send().await;
        match shown {
            Ok(r) => r.json::<Value>().await.ok().is_some_and(|v| v["capabilities"].as_array().is_some_and(|c| c.iter().any(|x| x == "vision"))),
            Err(_) => false,
        }
    }

    /// A question about a picture (`mime`, base64 `data`), answered in words.
    pub async fn see(&self, model: &str, system: &str, prompt: &str, mime: &str, data: &str) -> Result<String> {
        if let Some(c) = &self.cloud {
            return Ok(prose(&c.see(&self.http, model, system, prompt, mime, data).await?));
        }
        let body = json!({
            "model": model,
            "stream": false,
            "think": false,
            "keep_alive": "30m",
            // A picture takes a good part of the default window by itself.
            "options": { "temperature": 0.1, "num_ctx": 8192 },
            "messages": [
                { "role": "system", "content": system },
                { "role": "user", "content": prompt, "images": [data] }
            ]
        });
        let v = self.post_chat(body).await?;
        Ok(prose(v["message"]["content"].as_str().unwrap_or_default()))
    }

    /// Ollama reads only the first few thousand tokens unless told otherwise,
    /// so a long prompt (a whole year of notes) asks for a bigger window.
    /// Short prompts keep the default, so the model isn't reloaded for them.
    async fn post_chat(&self, mut body: Value) -> Result<Value> {
        let _turn = TURN.lock().await;
        // Asking for a different window than the model has loaded makes Ollama
        // load it all again, which for a big model takes longer than the answer.
        // A window at least as big as needed is already there: use it.
        if let Some(want) = body["options"]["num_ctx"].as_u64() {
            if self.loaded_window(body["model"].as_str().unwrap_or("")).await.is_some_and(|have| have >= want) {
                if let Some(o) = body["options"].as_object_mut() {
                    o.remove("num_ctx");
                }
            }
        }
        let model = body["model"].as_str().unwrap_or("the model").to_string();
        let resp = match self.http.post(format!("{}/api/chat", self.base)).timeout(Duration::from_secs(300)).json(&body).send().await {
            Ok(r) => r,
            Err(e) if e.is_timeout() => crate::bail!("{model} took over 5 minutes to answer. A smaller model in Settings would be faster."),
            Err(e) if e.is_connect() => crate::bail!("Couldn't reach Ollama. Is it running?"),
            Err(e) => return Err(e.into()),
        };
        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            crate::bail!("Ollama said {status}: {text}");
        }
        Ok(resp.json().await?)
    }

    /// The window `model` is loaded with now, if it's loaded.
    async fn loaded_window(&self, model: &str) -> Option<u64> {
        let v: Value = self.http.get(format!("{}/api/ps", self.base)).timeout(Duration::from_secs(3)).send().await.ok()?.json().await.ok()?;
        loaded_window_in(&v, model)
    }

    /// Every installed model, with what it can do and whether it's loaded.
    pub async fn model_infos(&self) -> Result<Vec<ModelInfo>> {
        let tags: Value = self.http.get(format!("{}/api/tags", self.base)).timeout(Duration::from_secs(5)).send().await?.error_for_status()?.json().await?;
        let loaded: Vec<String> = match self.http.get(format!("{}/api/ps", self.base)).timeout(Duration::from_secs(5)).send().await {
            Ok(r) => r.json::<Value>().await.ok().and_then(|v| v["models"].as_array().map(|a| a.iter().filter_map(|m| m["name"].as_str().map(str::to_string)).collect())).unwrap_or_default(),
            Err(_) => vec![],
        };
        let mut out = vec![];
        for m in tags["models"].as_array().into_iter().flatten() {
            let Some(name) = m["name"].as_str() else { continue };
            let show: Value = match self.http.post(format!("{}/api/show", self.base)).timeout(Duration::from_secs(5)).json(&json!({ "model": name })).send().await {
                Ok(r) => r.json().await.unwrap_or(Value::Null),
                Err(_) => Value::Null,
            };
            let capabilities: Vec<String> = show["capabilities"].as_array().map(|a| a.iter().filter_map(|c| c.as_str().map(str::to_string)).collect()).unwrap_or_default();
            out.push(ModelInfo {
                name: name.to_string(),
                size_gb: (m["size"].as_f64().unwrap_or(0.0) / 1e9 * 10.0).round() / 10.0,
                parameters: m["details"]["parameter_size"].as_str().unwrap_or("").to_string(),
                family: m["details"]["family"].as_str().unwrap_or("").to_string(),
                embedding: capabilities.iter().any(|c| c == "embedding"),
                thinking: capabilities.iter().any(|c| c == "thinking"),
                loaded: loaded.iter().any(|l| l == name),
            });
        }
        out.sort_by(|a, b| a.embedding.cmp(&b.embedding).then(a.size_gb.partial_cmp(&b.size_gb).unwrap_or(std::cmp::Ordering::Equal)));
        Ok(out)
    }

    /// How long a model takes for a tiny job, in seconds, and how much of
    /// that was loading it into memory.
    pub async fn speed_test(&self, model: &str) -> Result<SpeedTest> {
        if self.cloud.is_some() {
            let start = std::time::Instant::now();
            let schema = json!({ "type": "object", "properties": { "label": { "type": "string" } }, "required": ["label"] });
            let v = self.chat_json(model, "You name things in one or two words.", "Give a one or two word label for a note about migrating the token service to the new platform.", schema).await?;
            let seconds = (start.elapsed().as_secs_f64() * 10.0).round() / 10.0;
            return Ok(SpeedTest { seconds, load_seconds: 0.0, answer: v["label"].as_str().unwrap_or_default().to_string() });
        }
        let _turn = TURN.lock().await;
        let body = json!({
            "model": model, "stream": false, "think": false, "keep_alive": "30m",
            "format": { "type": "object", "properties": { "label": { "type": "string" } }, "required": ["label"] },
            "options": { "temperature": 0.1 },
            "messages": [{ "role": "user", "content": "Give a one or two word label for a note about migrating the token service to the new platform." }]
        });
        let v: Value = match self.http.post(format!("{}/api/chat", self.base)).timeout(Duration::from_secs(300)).json(&body).send().await {
            Ok(r) => r.error_for_status()?.json().await?,
            Err(e) if e.is_timeout() => crate::bail!("{model} took over 5 minutes."),
            Err(e) => return Err(e.into()),
        };
        let ns = |k: &str| v[k].as_f64().unwrap_or(0.0) / 1e9;
        let answer: String = serde_json::from_str::<Value>(v["message"]["content"].as_str().unwrap_or("{}")).ok().and_then(|j| j["label"].as_str().map(str::to_string)).unwrap_or_default();
        Ok(SpeedTest { seconds: (ns("total_duration") * 10.0).round() / 10.0, load_seconds: (ns("load_duration") * 10.0).round() / 10.0, answer })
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


/// An answer as Markdown: code fences around the whole answer come off, and
/// JSON becomes headings and bullets.
pub fn prose(answer: &str) -> String {
    let t = answer.trim();
    let unfenced = t
        .strip_prefix("```")
        .and_then(|r| r.split_once('\n'))
        .and_then(|(_, r)| r.trim_end().strip_suffix("```"))
        .map(str::trim)
        .unwrap_or(t);
    match serde_json::from_str::<Value>(unfenced) {
        Ok(v @ (Value::Object(_) | Value::Array(_))) => json_to_markdown(&v),
        _ if unfenced != t && !unfenced.starts_with(['{', '[']) => unfenced.to_string(),
        _ => t.to_string(),
    }
}

fn label(key: &str) -> String {
    // camelCase and snake_case keys become words: valueDelivered -> Value delivered
    let mut out = String::new();
    for (i, c) in key.replace(['_', '-'], " ").chars().enumerate() {
        if c.is_uppercase() && i > 0 && !out.ends_with(' ') {
            out.push(' ');
            out.extend(c.to_lowercase());
        } else if i == 0 {
            out.extend(c.to_uppercase());
        } else {
            out.push(c);
        }
    }
    let lower = out.to_lowercase();
    match lower.as_str() {
        "ais" | "action items" => "Action items".into(),
        _ => out,
    }
}

fn scalar(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.trim().to_string()).filter(|s| !s.is_empty()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(if *b { "yes" } else { "no" }.into()),
        _ => None,
    }
}

/// One line for an object in a list: its main field in bold, the rest after.
fn item_line(o: &serde_json::Map<String, Value>) -> String {
    const MAIN: [&str; 8] = ["decision", "title", "name", "item", "text", "task", "summary", "risk"];
    let main_key = MAIN.iter().find(|k| o.contains_key(**k)).map(|k| k.to_string()).or_else(|| o.keys().next().cloned());
    let main = main_key.as_ref().and_then(|k| scalar(&o[k])).unwrap_or_default();
    let rest: Vec<String> = o
        .iter()
        .filter(|(k, _)| Some(*k) != main_key.as_ref())
        .filter_map(|(k, v)| {
            let s = scalar(v).or_else(|| v.as_array().map(|a| a.iter().filter_map(scalar).collect::<Vec<_>>().join(", ")).filter(|s| !s.is_empty()))?;
            Some(if matches!(k.as_str(), "why" | "reason" | "context" | "details" | "description") { s } else { format!("{}: {s}", label(k).to_lowercase()) })
        })
        .collect();
    if rest.is_empty() { format!("- **{main}**") } else { format!("- **{main}** — {}", rest.join(" · ")) }
}

fn json_to_markdown(v: &Value) -> String {
    let mut out: Vec<String> = vec![];
    fn walk(out: &mut Vec<String>, key: Option<&str>, v: &Value, depth: usize) {
        match v {
            Value::Object(o) => {
                if let Some(k) = key {
                    out.push(format!("\n{} {}\n", if depth <= 1 { "##" } else { "###" }, label(k)));
                }
                for (k, v) in o {
                    match v {
                        Value::Object(_) | Value::Array(_) => walk(out, Some(k), v, depth + 1),
                        _ if matches!(k.as_str(), "in short" | "In short" | "summary" | "inShort" | "in_short") && depth == 0 => {
                            out.insert(0, format!("**In short:** {}\n", scalar(v).unwrap_or_default()));
                        }
                        _ => {
                            if let Some(s) = scalar(v) {
                                out.push(format!("**{}:** {s}  ", label(k)));
                            }
                        }
                    }
                }
            }
            Value::Array(a) => {
                if a.is_empty() {
                    return;
                }
                if let Some(k) = key {
                    out.push(format!("\n{} {}\n", if depth <= 1 { "##" } else { "###" }, label(k)));
                }
                for item in a {
                    match item {
                        Value::Object(o) => out.push(item_line(o)),
                        other => {
                            if let Some(s) = scalar(other) {
                                out.push(format!("- {s}"));
                            }
                        }
                    }
                }
            }
            other => {
                if let Some(s) = scalar(other) {
                    out.push(s);
                }
            }
        }
    }
    walk(&mut out, None, v, 0);
    out.join("\n").replace("\n\n\n", "\n\n").trim().to_string()
}

#[cfg(test)]
mod prose_tests {
    use super::prose;

    #[test]
    fn json_answers_become_markdown() {
        let a = "```json\n{\"valueDelivered\": \"Cutover date confirmed\", \"Decisions\": [{\"decision\": \"Confirm cutover\", \"why\": \"Smooth migration\", \"who\": \"Sarah\", \"when\": \"Dec 19\"}]}\n```";
        let md = prose(a);
        assert!(!md.contains('{'), "{md}");
        assert!(md.contains("**Value delivered:** Cutover date confirmed"), "{md}");
        assert!(md.contains("## Decisions"), "{md}");
        assert!(md.contains("- **Confirm cutover** — Smooth migration · who: Sarah · when: Dec 19"), "{md}");
        assert_eq!(prose("```markdown\n## Done\n- a\n```"), "## Done\n- a");
        assert_eq!(prose("Plain words."), "Plain words.");
        let summary = prose("{\"summary\": {\"In short\": \"Roadmap notes\", \"What's happening\": [\"Build fruit stand\"]}}");
        assert!(summary.contains("Roadmap notes") && summary.contains("- Build fruit stand"), "{summary}");
    }
}

/// The window `model` is loaded with, from Ollama's list of loaded models.
fn loaded_window_in(ps: &Value, model: &str) -> Option<u64> {
    let same = |n: &str| n == model || n.strip_suffix(":latest") == Some(model) || model.strip_suffix(":latest") == Some(n);
    ps["models"].as_array()?.iter().find(|m| m["name"].as_str().is_some_and(same))?["context_length"].as_u64()
}

/// Sampling options, with a context window big enough for the prompt.
fn options(temperature: f64, system: &str, user: &str) -> Value {
    let tokens = (system.len() + user.len()) / 3 + 1500;
    if tokens <= 4096 {
        json!({ "temperature": temperature })
    } else {
        json!({ "temperature": temperature, "num_ctx": tokens.next_power_of_two().clamp(8192, 32768) })
    }
}

#[cfg(test)]
mod window_tests {
    use super::*;

    #[test]
    fn a_loaded_models_window_is_found_by_name() {
        let ps = json!({ "models": [
            { "name": "qwen4:35b-a3b", "context_length": 32768 },
            { "name": "nomic-embed-text:latest", "context_length": 2048 }
        ]});
        assert_eq!(loaded_window_in(&ps, "qwen4:35b-a3b"), Some(32768));
        assert_eq!(loaded_window_in(&ps, "nomic-embed-text"), Some(2048));
        assert_eq!(loaded_window_in(&ps, "qwen3.5:9b"), None);
        assert_eq!(loaded_window_in(&json!({}), "qwen4:35b-a3b"), None);
    }
}
