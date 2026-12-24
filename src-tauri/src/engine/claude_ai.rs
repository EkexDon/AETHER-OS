//! Claude through Anthropic's own API, with the user's API key.
//!
//! Requests go to `api.anthropic.com` and nowhere else, and only while
//! "Claude" is the chosen provider. The request itself, retries and the
//! event stream are left to Anthropic's official client.

use std::time::Duration;

use anthropic::error::ErrorEvent;
use anthropic::types::beta::messages::{
    BetaCacheControl, BetaContentBlock, BetaContentBlockParam, BetaEffortLevel, BetaFallbacksParam,
    BetaMessage, BetaMessageParam, BetaOutputConfig, BetaStopReason, BetaThinkingConfigAdaptive,
    BetaTool, BetaToolInputSchema, BetaToolResultBlockParam, BetaToolUnion, MessageCreateParams,
};
use anthropic::types::models::ModelListParams;
use anthropic::{ApiErrorKind, CallError, Client, StreamError};

use crate::engine::error::AetherError;
use crate::engine::intel::tools;
use crate::engine::intel::transcript::{Entry, ToolCall, ToolResult, Transcript};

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

fn request(system: &str, messages: Vec<BetaMessageParam>, model: &str) -> MessageCreateParams {
    let mut params = MessageCreateParams::new(model, messages, MAX_TOKENS).system(system);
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

/// The app's tools, in the form the API wants.
fn tool_params() -> Result<Vec<BetaToolUnion>, AetherError> {
    tools::offered(false)
        .map(|tool| {
            let schema = BetaToolInputSchema::try_from(tool.schema())
                .map_err(|e| AetherError::InvalidInput(format!("tool {}: {e}", tool.name)))?;
            Ok(BetaTool::new(&tool.name, schema)
                .description(&tool.about)
                .into())
        })
        .collect()
}

fn result_block(result: &ToolResult) -> BetaContentBlockParam {
    // The API refuses an empty text.
    let content = if result.content.trim().is_empty() {
        "(nothing)"
    } else {
        &result.content
    };
    BetaToolResultBlockParam::new(&result.id)
        .content(content)
        .is_error(result.is_error)
        .into()
}

/// The conversation as Claude's messages. What was sent once is sent the same
/// way ever after; Claude's own messages go back exactly as they came.
fn messages_of(transcript: &Transcript) -> Vec<BetaMessageParam> {
    let mut native_calls = false;
    let mut messages = Vec::new();
    for entry in &transcript.entries {
        match entry {
            Entry::User { context, text } if context.is_empty() => {
                messages.push(BetaMessageParam::user(text.as_str()));
            }
            Entry::User { context, text } => {
                messages.push(BetaMessageParam::user(format!(
                    "{context}\n\n# The user says\n{text}"
                )));
            }
            Entry::Assistant { text, raw, .. } => {
                let stored = raw
                    .as_deref()
                    .and_then(|raw| serde_json::from_str(raw).ok());
                native_calls = stored.is_some();
                match stored {
                    Some(json) => messages.push(BetaMessageParam::from_raw(json)),
                    None if text.trim().is_empty() => {
                        messages.push(BetaMessageParam::assistant("(stopped)"));
                    }
                    None => messages.push(BetaMessageParam::assistant(text.as_str())),
                }
            }
            Entry::Results { items, note } if native_calls => {
                let mut blocks: Vec<BetaContentBlockParam> =
                    items.iter().map(result_block).collect();
                if let Some(note) = note {
                    blocks.push(BetaContentBlockParam::text(note.as_str()));
                }
                messages.push(BetaMessageParam::user(blocks));
            }
            Entry::Results { items, note } => {
                // Calls another model wrote as text.
                let mut parts: Vec<String> = items
                    .iter()
                    .map(|i| format!("Result of {}:\n{}", i.name, i.content))
                    .collect();
                parts.extend(note.clone());
                messages.push(BetaMessageParam::user(parts.join("\n\n")));
            }
        }
    }
    messages
}

/// Take out what the API does not accept back: empty text, and the thinking
/// and calls of a model that declined before another one took over.
fn clean(message: &mut BetaMessage) {
    let takeover = message
        .content
        .iter()
        .rposition(|block| block.kind() == "fallback");
    let mut index = 0;
    message.content.retain(|block| {
        let declined = takeover.is_some_and(|at| index < at);
        index += 1;
        match block {
            BetaContentBlock::Text(text) => !text.text.is_empty(),
            _ => {
                !(declined && matches!(block.kind(), "thinking" | "redacted_thinking" | "tool_use"))
            }
        }
    });
}

/// One message of Claude inside a turn of the agent.
#[derive(Debug)]
pub struct ClaudeStep {
    pub text: String,
    pub calls: Vec<ToolCall>,
    /// The whole message, to send back with the next step.
    pub raw: String,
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
        on_text: F,
    ) -> Result<(), AetherError>
    where
        F: FnMut(String) + Send,
    {
        let params = request(
            system_prompt,
            vec![BetaMessageParam::user(user_prompt)],
            model,
        );
        self.stream(params, api_key, on_text).await.map(|_| ())
    }

    /// The next step of the agent: text, tool calls or both.
    pub async fn step<F>(
        &self,
        transcript: &Transcript,
        model: &str,
        api_key: &str,
        on_text: F,
    ) -> Result<ClaudeStep, AetherError>
    where
        F: FnMut(String) + Send,
    {
        let params = request(&transcript.system, messages_of(transcript), model)
            .tools(tool_params()?)
            .cache_control(BetaCacheControl::ephemeral());
        let mut message = self.stream(params, api_key, on_text).await?;
        clean(&mut message);
        let calls = message
            .tool_uses()
            .map(|call| {
                Ok(ToolCall {
                    id: call.id.clone(),
                    name: call.name.clone(),
                    input: call.parse_input().map_err(|e| {
                        AetherError::Message(format!("Claude sent an incomplete step: {e}"))
                    })?,
                })
            })
            .collect::<Result<_, AetherError>>()?;
        let text = message.text();
        let raw = serde_json::to_string(&BetaMessageParam::from(message))
            .map_err(|e| AetherError::Message(format!("Claude: {e}")))?;
        Ok(ClaudeStep { text, calls, raw })
    }

    async fn stream<F>(
        &self,
        params: MessageCreateParams,
        api_key: &str,
        mut on_text: F,
    ) -> Result<BetaMessage, AetherError>
    where
        F: FnMut(String) + Send,
    {
        let client = self.client(api_key)?;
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
            _ => Ok(message),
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

    /// Claude thinks, says a word and asks for two tools.
    fn with_calls() -> String {
        let block = |index: usize, start: &str, delta: &str| {
            [
                (
                    "content_block_start",
                    format!(
                        r#"{{"type":"content_block_start","index":{index},"content_block":{start}}}"#
                    ),
                ),
                (
                    "content_block_delta",
                    format!(r#"{{"type":"content_block_delta","index":{index},"delta":{delta}}}"#),
                ),
                (
                    "content_block_stop",
                    format!(r#"{{"type":"content_block_stop","index":{index}}}"#),
                ),
            ]
        };
        let mut parts = vec![(START.0, START.1.to_owned())];
        parts.extend(block(
            0,
            r#"{"type":"thinking","thinking":"","signature":""}"#,
            r#"{"type":"signature_delta","signature":"sig=="}"#,
        ));
        parts.extend(block(
            1,
            r#"{"type":"text","text":""}"#,
            r#"{"type":"text_delta","text":"Let me look."}"#,
        ));
        parts.extend(block(
            2,
            r#"{"type":"tool_use","id":"t1","name":"read_note","input":{}}"#,
            r#"{"type":"input_json_delta","partial_json":"{\"path\":\"Plan\",\"from_line\":3}"}"#,
        ));
        parts.extend(block(
            3,
            r#"{"type":"tool_use","id":"t2","name":"list_tasks","input":{}}"#,
            r#"{"type":"input_json_delta","partial_json":"{}"}"#,
        ));
        parts.push(("message_delta", r#"{"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":7}}"#.to_owned()));
        parts.push(("message_stop", r#"{"type":"message_stop"}"#.to_owned()));
        let parts: Vec<(&str, &str)> = parts.iter().map(|(n, d)| (*n, d.as_str())).collect();
        events(&parts)
    }

    #[tokio::test]
    async fn a_step_brings_tool_calls_and_goes_back_exactly_as_it_came() {
        let mut transcript = Transcript {
            system: "You are AETHER.".into(),
            ..Transcript::default()
        };
        transcript.push_user("# Now\nMonday".into(), "What is my plan?".into());

        let (engine, received) = server("200 OK", "text/event-stream", &with_calls());
        let mut said = String::new();
        let step = engine
            .step(&transcript, "claude-opus-5-6", KEY, |t| said.push_str(&t))
            .await
            .expect("step");
        assert_eq!(
            (said.as_str(), step.text.as_str()),
            ("Let me look.", "Let me look.")
        );
        assert_eq!(step.calls.len(), 2);
        assert_eq!(step.calls[0].name, "read_note");
        assert_eq!(step.calls[0].input["from_line"], 3);

        let first = body_of(&received.recv().expect("request"));
        let tools = first["tools"].as_array().expect("tools");
        assert_eq!(tools.len(), tools::offered(false).count());
        assert_eq!(tools[0]["name"], "search_notes");
        assert_eq!(tools[0]["input_schema"]["required"][0], "query");
        assert_eq!(first["cache_control"]["type"], "ephemeral");
        assert!(first.get("tool_choice").is_none());

        // The next step carries the message unchanged, then all results.
        transcript.entries.push(Entry::Assistant {
            text: step.text,
            calls: step.calls,
            raw: Some(step.raw),
        });
        transcript.answer_open_calls(
            vec![ToolResult {
                id: "t1".into(),
                name: "read_note".into(),
                content: String::new(),
                is_error: false,
            }],
            Some("Last step.".into()),
        );
        let (engine, received) = server("200 OK", "text/event-stream", &answer("end_turn"));
        engine
            .step(&transcript, "claude-opus-5-6", KEY, |_| {})
            .await
            .expect("second step");
        let second = body_of(&received.recv().expect("request"));
        assert_eq!(second["system"], first["system"]);
        assert_eq!(second["tools"], first["tools"]);
        assert_eq!(second["messages"][0], first["messages"][0]);
        let claude = &second["messages"][1]["content"];
        assert_eq!(claude[0]["type"], "thinking");
        assert_eq!(claude[0]["signature"], "sig==");
        assert_eq!(
            claude[2]["input"].to_string(),
            r#"{"path":"Plan","from_line":3}"#
        );
        let results = &second["messages"][2]["content"];
        assert_eq!(results[0]["tool_use_id"], "t1");
        assert!(results[0]["content"].to_string().contains("(nothing)"));
        assert_eq!(results[1]["tool_use_id"], "t2");
        assert_eq!(results[1]["is_error"], true);
        assert_eq!(results[2]["text"], "Last step.");
    }

    #[test]
    fn what_a_declining_model_left_behind_is_not_sent_back() {
        let mut message = serde_json::from_value::<BetaMessage>(serde_json::json!({
            "id": "m", "type": "message", "role": "assistant", "model": "claude-opus-4-8",
            "stop_reason": "end_turn", "stop_sequence": null,
            "usage": { "input_tokens": 1, "output_tokens": 1 },
            "content": [
                { "type": "thinking", "thinking": "", "signature": "a" },
                { "type": "text", "text": "Half" },
                { "type": "fallback", "from": { "model": "claude-opus-5-6" }, "to": { "model": "claude-opus-4-8" }, "trigger": { "type": "refusal", "category": null } },
                { "type": "thinking", "thinking": "", "signature": "b" },
                { "type": "text", "text": "" },
                { "type": "text", "text": "Whole" }
            ]
        }))
        .expect("message");
        clean(&mut message);
        let kinds: Vec<&str> = message.content.iter().map(|b| b.kind()).collect();
        assert_eq!(kinds, ["text", "fallback", "thinking", "text"]);
    }

    #[test]
    fn a_chat_from_another_model_goes_on_with_claude() {
        let mut t = Transcript::default();
        t.push_user(String::new(), "Hi".into());
        t.entries.push(Entry::Assistant {
            text: String::new(),
            calls: vec![],
            raw: None,
        });
        t.entries.push(Entry::Results {
            items: vec![ToolResult {
                id: "x".into(),
                name: "read_note".into(),
                content: "text".into(),
                is_error: false,
            }],
            note: None,
        });
        let json = serde_json::to_value(messages_of(&t)).expect("json");
        assert!(json[1].to_string().contains("(stopped)"));
        assert!(json[2].to_string().contains("Result of read_note"));
        assert!(!json[2].to_string().contains("tool_result"));
    }
}
