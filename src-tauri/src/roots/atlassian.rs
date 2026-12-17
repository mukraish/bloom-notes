//! Jira and Confluence roots (Atlassian Cloud, email + API token).

use crate::error::Result;
use crate::model::{ConfluencePage, JiraIssue, Person};
use crate::text;
use serde_json::Value;
use std::time::Duration;

pub struct Creds {
    pub base: String,
    pub email: String,
    pub token: String,
}

impl Creds {
    fn get(&self, http: &reqwest::Client, url: String) -> reqwest::RequestBuilder {
        http.get(url).basic_auth(&self.email, Some(&self.token)).timeout(Duration::from_secs(10)).header("Accept", "application/json")
    }
}

pub async fn jira_issue(http: &reqwest::Client, c: &Creds, key: &str) -> Result<JiraIssue> {
    let base = c.base.trim_end_matches('/');
    let v: Value = c
        .get(http, format!("{base}/rest/api/3/issue/{key}?fields=summary,status,assignee"))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    Ok(parse_issue(&v, base, key))
}

fn parse_issue(v: &Value, base: &str, key: &str) -> JiraIssue {
    let f = &v["fields"];
    JiraIssue {
        key: v["key"].as_str().unwrap_or(key).to_string(),
        summary: f["summary"].as_str().unwrap_or_default().to_string(),
        status: f["status"]["name"].as_str().unwrap_or("Unknown").to_string(),
        status_category: f["status"]["statusCategory"]["key"].as_str().unwrap_or("unknown").to_string(),
        assignee: f["assignee"]["displayName"].as_str().map(str::to_string),
        url: format!("{base}/browse/{key}"),
    }
}

pub async fn search_users(http: &reqwest::Client, c: &Creds, query: &str) -> Result<Vec<Person>> {
    let base = c.base.trim_end_matches('/');
    let v: Value = c
        .get(http, format!("{base}/rest/api/3/user/search"))
        .query(&[("query", query), ("maxResults", "8")])
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    Ok(v.as_array()
        .map(|a| {
            a.iter()
                .filter(|u| u["accountType"] == "atlassian" && u["active"].as_bool() != Some(false))
                .filter_map(|u| {
                    Some(Person {
                        name: u["displayName"].as_str()?.to_string(),
                        email: u["emailAddress"].as_str().map(str::to_string),
                        source: Some("jira".into()),
                    })
                })
                .collect()
        })
        .unwrap_or_default())
}

/// A Confluence page's real title, or a best guess from its URL without credentials.
pub async fn confluence_page(http: &reqwest::Client, c: Option<&Creds>, url: &str) -> ConfluencePage {
    let guess = ConfluencePage { title: text::title_from_confluence_url(url), url: url.to_string() };
    let (Some(c), Some(id)) = (c, text::confluence_page_id(url)) else { return guess };
    let base = c.base.trim_end_matches('/');
    let resp = c.get(http, format!("{base}/api/v2/pages/{id}")).send().await;
    match resp {
        Ok(r) if r.status().is_success() => match r.json::<Value>().await {
            Ok(v) => ConfluencePage { title: v["title"].as_str().map(str::to_string).unwrap_or(guess.title), url: url.to_string() },
            Err(_) => guess,
        },
        _ => guess,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_an_issue() {
        let v = json!({"key": "PLAT-1", "fields": {"summary": "Fix auth", "status": {"name": "In Progress", "statusCategory": {"key": "indeterminate"}}, "assignee": {"displayName": "Diego"}}});
        let i = parse_issue(&v, "https://acme.atlassian.net", "PLAT-1");
        assert_eq!(i.status_category, "indeterminate");
        assert_eq!(i.assignee.as_deref(), Some("Diego"));
        assert_eq!(i.url, "https://acme.atlassian.net/browse/PLAT-1");
    }
}
