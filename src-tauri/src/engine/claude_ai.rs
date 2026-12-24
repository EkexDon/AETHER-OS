//! Claude through Anthropic's own API, with the user's API key.
//!
//! Requests go to `api.anthropic.com` and nowhere else, and only while
//! "Claude" is the chosen provider. The request itself, retries and the
//! event stream are left to Anthropic's official client.

use std::time::Duration;

use anthropic::error::ErrorEvent;
use anthropic::types::beta::messages::{
    BetaEffortLevel, BetaFallbacksParam, BetaMessageParam, BetaOutputConfig, BetaStopReason,
    BetaThinkingConfigAdaptive, MessageCreateParams,
};
use anthropic::types::models::ModelListParams;
use anthropic::{ApiErrorKind, CallError, Client, StreamError};

use crate::engine::error::AetherError;

/// Shown wherever Claude is asked without a key.
pub const MISSING_KEY: &str = "No Claude API key yet. Add it in Settings → Models.";

/// Room for the thinking and the answer together; every current model takes it.
const MAX_TOKENS: i64 = 64_000;
/// Lets the API hand a request that a model's safety check declines to
/// another Claude model, instead of answering nothing.
const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";

/// Models before Claude 4.6 know neither adaptive thinking nor effort.
fn is_older(model: &str) -> bool {
    ["-3-", "-4-0", "-4-1", "-4-5", "-4-2025"]
        .iter()
        .any(|part| model.contains(part))
        || model.starts_with("claude-3")
}

/// The API offers a second model for these; for others the setting does nothing or fails.
fn has_fallback(model: &str) -> bool {
    [
        "claude-fable-5",
        "claude-opus-5",
        "claude-sonnet-5-5",
        "claude-sonnet-5-6",
    ]
    .iter()
    .any(|name| model.starts_with(name))
}

/// A key that can only be a mix-up is refused before it is stored. The form
/// of real keys may change, so everything else is left to Anthropic.
pub fn check_key_form(key: &str) -> Result<(), AetherError> {
    let key = key.trim();
    let problem = if key.starts_with("sk-or-") {
        "This is an OpenRouter key. Claude needs a key from the Claude Console (it starts with sk-ant-)."
    } else if key.starts_with("sk-ant-admin") {
        "This is an admin key, which cannot chat. Create a normal API key in the Claude Console."
    } else if key.chars().any(|c| c.is_whitespace() || c.is_control()) {
        "The key contains a space or a line break. Copy it again."
    } else {
        return Ok(());
    };
    Err(AetherError::Message(problem.to_owned()))
}

fn request(system: &str, user: &str, model: &str) -> MessageCreateParams {
    let mut params =
        MessageCreateParams::new(model, [BetaMessageParam::user(user)], MAX_TOKENS).system(system);
    if !is_older(model) {
        params = params
            .thinking(BetaThinkingConfigAdaptive::new())
            .output_config(BetaOutputConfig::new().effort(BetaEffortLevel::Medium));
    }
    if has_fallback(model) {
        params = params
            .add_beta(FALLBACK_BETA)
            .fallbacks(BetaFallbacksParam::Default);
    }
    params
}

/// What went wrong, in words that say what to do about it.
fn explain(kind: ApiErrorKind, message: Option<&str>) -> String {
    match kind {
        ApiErrorKind::Authentication => {
            "Anthropic does not accept this API key. Check it in Settings → Models.".to_owned()
        }
        ApiErrorKind::PaymentRequired => {
            "The Claude account has no credit left. Add some in the Claude Console.".to_owned()
        }
        ApiErrorKind::RateLimit => {
            "Claude's limit for this key is reached. Try again in a moment.".to_owned()
        }
        ApiErrorKind::Overloaded | ApiErrorKind::ServiceUnavailable => {
            "Claude is busy right now. Try again in a moment.".to_owned()
        }
        _ => match message {
            Some(text) => format!("Claude: {text}"),
            None => "Claude could not answer. Try again.".to_owned(),
        },
    }
}

const UNREACHABLE: &str = "Claude is not reachable. Check your internet connection.";
const TOO_SLOW: &str = "Claude took too long to answer. Try again.";

fn event_error(event: &ErrorEvent) -> AetherError {
    AetherError::Message(explain(event.kind(), event.message()))
}

fn call_error(error: CallError) -> AetherError {
    AetherError::Message(match &error {
        CallError::Api(api) => explain(api.kind(), api.message()),
        CallError::Connection(_) => UNREACHABLE.to_owned(),
        CallError::Timeout(_) => TOO_SLOW.to_owned(),
        _ => format!("Claude: {error}"),
    })
}

fn stream_error(error: StreamError) -> AetherError {
    match &error {
        StreamError::Event(event) => event_error(event),
        StreamError::Connection(_) => AetherError::Message(
            "The connection to Claude broke off in the middle of the answer.".to_owned(),
        ),
        StreamError::Timeout(_) => AetherError::Message(TOO_SLOW.to_owned()),
        _ => AetherError::Message(format!("Claude: {error}")),
    }
}

/// Talks to Claude with the key given to each call; keeps no secret itself.
#[derive(Clone, Default)]
pub struct ClaudeEngine {
    /// Only tests set it.
    base_url: Option<String>,
}

impl ClaudeEngine {
    pub fn new() -> Self {
        Self::default()
    }

    #[cfg(test)]
    fn with_base_url(url: String) -> Self {
        Self {
            base_url: Some(url),
        }
    }

    fn client(&self, api_key: &str) -> Result<Client, AetherError> {
        let api_key = api_key.trim();
        if api_key.is_empty() {
            return Err(AetherError::Message(MISSING_KEY.to_owned()));
        }
        let mut builder = Client::builder()
            .api_key(api_key)
            .connect_timeout(Duration::from_secs(10));
        if let Some(url) = &self.base_url {
            builder = builder.base_url(url).no_proxy().max_retries(0);
        }
        // The message must not repeat the key.
        builder.build().map_err(|_| {
            AetherError::Message(
                "This Claude API key has characters a key cannot have. Copy it again.".to_owned(),
            )
        })
    }

    /// The models this key may use, newest first.
    pub async fn list_models(&self, api_key: &str) -> Result<Vec<String>, AetherError> {
        let client = self.client(api_key)?;
        let mut pages = client.models().list(ModelListParams::new()).auto_pager();
        let mut models = Vec::new();
        while let Some(model) = pages.try_next().await.map_err(call_error)? {
            models.push(model.id);
        }
        Ok(models)
    }

    /// Stream an answer, invoking the callback for every piece of text.
    pub async fn stream_chat_response<F>(
        &self,
        system_prompt: &str,
        user_prompt: &str,
        model: &str,
        api_key: &str,
        mut on_text: F,
    ) -> Result<(), AetherError>
    where
        F: FnMut(String) + Send,
    {
        let client = self.client(api_key)?;
        let params = request(system_prompt, user_prompt, model);
        let mut stream = client
            .beta()
            .messages()
            .create_stream(params)
            .accumulate()
            .await
            .map_err(call_error)?;
        while let Some(event) = stream.try_next().await.map_err(stream_error)? {
            if let Some(text) = event.text_delta() {
                on_text(text.to_owned());
            }
        }
        let message = stream.final_message().await.map_err(stream_error)?;
        match message.stop_reason {
            Some(BetaStopReason::Refusal) => Err(AetherError::Message(
                "Claude declined to answer this. Try to ask in another way.".to_owned(),
            )),
            Some(BetaStopReason::MaxTokens) => Err(AetherError::Message(
                "Claude's answer was too long and is cut off. Ask for a shorter one.".to_owned(),
            )),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc::{channel, Receiver};

    const KEY: &str = "sk-ant-api03-test-0123456789";

    /// Answers one request with `status` and `body`; the receiver gets the
    /// request as it came over the wire.
    fn server(status: &str, kind: &str, body: &str) -> (ClaudeEngine, Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let url = format!("http://{}", listener.local_addr().expect("addr"));
        let reply = format!(
            "HTTP/1.1 {status}\r\ncontent-type: {kind}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        );
        let (sent, received) = channel();
        std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().expect("accept");
            let mut request = Vec::new();
            let mut chunk = [0u8; 4096];
            loop {
                let n = socket.read(&mut chunk).unwrap_or(0);
                request.extend_from_slice(&chunk[..n]);
                let text = String::from_utf8_lossy(&request).into_owned();
                let done = text.split_once("\r\n\r\n").is_some_and(|(head, body)| {
                    let length = head
                        .lines()
                        .find_map(|l| {
                            l.to_lowercase()
                                .strip_prefix("content-length:")?
                                .trim()
                                .parse::<usize>()
                                .ok()
                        })
                        .unwrap_or(0);
                    body.len() >= length
                });
                if n == 0 || done {
                    let _ = sent.send(text);
                    break;
                }
            }
            let _ = socket.write_all(reply.as_bytes());
        });
        (ClaudeEngine::with_base_url(url), received)
    }

    fn events(parts: &[(&str, &str)]) -> String {
        parts
            .iter()
            .map(|(name, data)| format!("event: {name}\ndata: {data}\n\n"))
            .collect()
    }

    const START: (&str, &str) = (
        "message_start",
        r#"{"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"claude-opus-5-6","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":9,"output_tokens":1}}}"#,
    );

    fn answer(stop: &str) -> String {
        let end = format!(
            r#"{{"type":"message_delta","delta":{{"stop_reason":"{stop}","stop_sequence":null}},"usage":{{"output_tokens":7}}}}"#
        );
        events(&[
            START,
            (
                "content_block_start",
                r#"{"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"","signature":""}}"#,
            ),
            (
                "content_block_delta",
                r#"{"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"abc"}}"#,
            ),
            (
                "content_block_stop",
                r#"{"type":"content_block_stop","index":0}"#,
            ),
            ("ping", r#"{"type":"ping"}"#),
            (
                "content_block_start",
                r#"{"type":"content_block_start","index":1,"content_block":{"type":"text","text":""}}"#,
            ),
            (
                "content_block_delta",
                r#"{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Grüß "}}"#,
            ),
            (
                "content_block_delta",
                r#"{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"dich"}}"#,
            ),
            (
                "content_block_stop",
                r#"{"type":"content_block_stop","index":1}"#,
            ),
            ("message_delta", &end),
            ("message_stop", r#"{"type":"message_stop"}"#),
        ])
    }

    async fn ask(engine: &ClaudeEngine, model: &str) -> (Result<(), String>, String) {
        let mut text = String::new();
        let result = engine
            .stream_chat_response("Be brief.", "Hallo?", model, KEY, |t| text.push_str(&t))
            .await
            .map_err(|e| e.to_string());
        (result, text)
    }

    fn body_of(request: &str) -> serde_json::Value {
        serde_json::from_str(request.split_once("\r\n\r\n").expect("body").1).expect("json")
    }

    #[tokio::test]
    async fn streams_the_answer_and_sends_what_the_model_needs() {
        let (engine, received) = server("200 OK", "text/event-stream", &answer("end_turn"));
        let (result, text) = ask(&engine, "claude-opus-5-6").await;
        assert_eq!(result, Ok(()));
        assert_eq!(text, "Grüß dich");

        let request = received.recv().expect("request");
        let head = request.to_lowercase();
        assert!(head.starts_with("post /v1/messages"), "{head}");
        assert!(head.contains(KEY));
        assert!(head.contains("anthropic-version:"));
        assert!(head.contains(FALLBACK_BETA));
        let body = body_of(&request);
        assert_eq!(body["model"], "claude-opus-5-6");
        assert_eq!(body["max_tokens"], MAX_TOKENS);
        assert_eq!(body["stream"], true);
        assert_eq!(body["thinking"]["type"], "adaptive");
        assert_eq!(body["output_config"]["effort"], "medium");
        assert_eq!(body["fallbacks"], "default");
        assert!(body["system"].to_string().contains("Be brief."));
        assert!(body["messages"].to_string().contains("Hallo?"));
        assert!(body.get("temperature").is_none());
    }

    #[tokio::test]
    async fn other_models_get_only_settings_they_know() {
        for (model, thinks, falls_back) in [
            ("claude-haiku-4-5", false, false),
            ("claude-opus-4-5-20251101", false, false),
            ("claude-haiku-5-5", true, false),
            ("claude-opus-4-8", true, false),
            ("claude-sonnet-5-6", true, true),
            ("claude-fable-5-2", true, true),
        ] {
            let (engine, received) = server("200 OK", "text/event-stream", &answer("end_turn"));
            assert_eq!(ask(&engine, model).await.0, Ok(()), "{model}");
            let body = body_of(&received.recv().expect("request"));
            assert_eq!(body.get("thinking").is_some(), thinks, "{model}");
            assert_eq!(body.get("output_config").is_some(), thinks, "{model}");
            assert_eq!(body.get("fallbacks").is_some(), falls_back, "{model}");
        }
    }

    #[tokio::test]
    async fn says_when_claude_declines_or_is_cut_off() {
        for (stop, words) in [("refusal", "declined"), ("max_tokens", "cut off")] {
            let (engine, _received) = server("200 OK", "text/event-stream", &answer(stop));
            let error = ask(&engine, "claude-opus-5-6").await.0.expect_err(stop);
            assert!(error.contains(words), "{error}");
        }
    }

    #[tokio::test]
    async fn an_error_in_the_middle_of_the_stream_is_reported() {
        let body = events(&[
            START,
            (
                "error",
                r#"{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}"#,
            ),
        ]);
        let (engine, _received) = server("200 OK", "text/event-stream", &body);
        let error = ask(&engine, "claude-opus-5-6")
            .await
            .0
            .expect_err("overloaded");
        assert!(error.contains("busy"), "{error}");
    }

    #[tokio::test]
    async fn explains_refused_requests_without_showing_the_key() {
        let error = |kind: &str, text: &str| {
            format!(r#"{{"type":"error","error":{{"type":"{kind}","message":"{text}"}}}}"#)
        };
        for (status, body, words) in [
            (
                "401 Unauthorized",
                error("authentication_error", "invalid x-api-key"),
                "does not accept this API key",
            ),
            (
                "402 Payment Required",
                error("billing_error", "no credit"),
                "no credit left",
            ),
            (
                "404 Not Found",
                error("not_found_error", "model: claude-9"),
                "model: claude-9",
            ),
            (
                "429 Too Many Requests",
                error("rate_limit_error", "slow down"),
                "limit for this key",
            ),
        ] {
            let (engine, _received) = server(status, "application/json", &body);
            let error = ask(&engine, "claude-opus-5-6").await.0.expect_err(status);
            assert!(error.contains(words), "{status}: {error}");
            assert!(!error.contains(KEY), "{error}");
        }
    }

    #[tokio::test]
    async fn lists_the_models_of_the_key() {
        let model = |id: &str| {
            format!(
                r#"{{"type":"model","id":"{id}","display_name":"x","created_at":"2026-10-01T00:00:00Z"}}"#
            )
        };
        let body = format!(
            r#"{{"data":[{},{}],"has_more":false,"first_id":"a","last_id":"b"}}"#,
            model("claude-opus-5-6"),
            model("claude-haiku-5-5")
        );
        let (engine, received) = server("200 OK", "application/json", &body);
        let models = engine.list_models(KEY).await.expect("models");
        assert_eq!(models, ["claude-opus-5-6", "claude-haiku-5-5"]);
        assert!(received
            .recv()
            .expect("request")
            .starts_with("GET /v1/models"));
    }

    #[tokio::test]
    async fn without_a_key_or_a_connection_nothing_is_sent() {
        let engine = ClaudeEngine::new();
        let error = engine.list_models("  ").await.expect_err("no key");
        assert!(error.to_string().contains("Add it in Settings"));

        let port = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let engine = ClaudeEngine::with_base_url(format!("http://127.0.0.1:{port}"));
        let error = engine.list_models(KEY).await.expect_err("offline");
        assert!(error.to_string().contains("not reachable"), "{error}");
    }
}
