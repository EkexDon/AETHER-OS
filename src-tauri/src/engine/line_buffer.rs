//! Splits a byte stream into complete lines.
//!
//! Model answers arrive as network chunks that may end in the middle of a
//! UTF-8 character. Decoding each chunk on its own turns such characters
//! into `U+FFFD`; this buffer keeps raw bytes and only decodes whole lines.

/// Accumulates stream bytes and yields finished lines.
#[derive(Debug, Default)]
pub struct LineBuffer {
    pending: Vec<u8>,
}

impl LineBuffer {
    /// An empty buffer.
    pub fn new() -> Self {
        Self::default()
    }

    /// Append `bytes` and return every line completed by them (trimmed,
    /// blank lines dropped).
    pub fn push(&mut self, bytes: &[u8]) -> Vec<String> {
        self.pending.extend_from_slice(bytes);
        let mut lines = Vec::new();
        let mut start = 0;
        while let Some(offset) = self.pending[start..].iter().position(|b| *b == b'\n') {
            push_line(&mut lines, &self.pending[start..start + offset]);
            start += offset + 1;
        }
        self.pending.drain(..start);
        lines
    }

    /// The last line when the stream ended without a newline.
    pub fn finish(self) -> Option<String> {
        let mut lines = Vec::new();
        push_line(&mut lines, &self.pending);
        lines.pop()
    }
}

fn push_line(lines: &mut Vec<String>, raw: &[u8]) {
    let text = String::from_utf8_lossy(raw);
    let trimmed = text.trim();
    if !trimmed.is_empty() {
        lines.push(trimmed.to_owned());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_characters_split_across_chunks() {
        let text = "{\"a\":\"Grüße 🚀\"}\n";
        for cut in 1..text.len() {
            let mut buffer = LineBuffer::new();
            let mut lines = buffer.push(&text.as_bytes()[..cut]);
            lines.extend(buffer.push(&text.as_bytes()[cut..]));
            assert_eq!(lines, vec![text.trim().to_owned()], "cut at byte {cut}");
        }
    }

    #[test]
    fn yields_several_lines_and_the_unterminated_rest() {
        let mut buffer = LineBuffer::new();
        assert_eq!(buffer.push(b"one\r\n\n  \ntwo\nthr"), vec!["one", "two"]);
        assert_eq!(buffer.push(b"ee"), Vec::<String>::new());
        assert_eq!(buffer.finish(), Some("three".to_owned()));
        assert_eq!(LineBuffer::new().finish(), None);
    }
}
