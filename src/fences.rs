//! Markdown fenced `mermaid` code-block scanner and surgical edit builder.
//!
//! All coordinates use 0-based line numbers and UTF-16 columns to match OpenIDEA's
//! `Position` / `Range` / `TextEdit` contract.

use openidea_plugin::{Position, Range, TextEdit};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JsonPosition {
    pub line: u32,
    pub col: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JsonRange {
    pub start: JsonPosition,
    pub end: JsonPosition,
}

impl From<JsonRange> for Range {
    fn from(r: JsonRange) -> Self {
        Range {
            start: Position { line: r.start.line, character: r.start.col },
            end: Position { line: r.end.line, character: r.end.col },
        }
    }
}

/// JSON command argument delivered by OpenIDEA's `markdown.codeBlock` menu (API 1.28)
/// and by this plugin's own `code-lenses` provider.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeBlockArg {
    pub path: Option<String>,
    pub language: Option<String>,
    pub info: Option<String>,
    pub text: Option<String>,
    pub start_line: Option<u32>,
    pub end_line: Option<u32>,
    pub content_range: Option<JsonRange>,
    pub read_only: Option<bool>,
    pub view_mode: Option<String>,
}

/// A scanned fenced `mermaid` code block in a Markdown document.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MermaidFence {
    pub info: String,
    pub text: String,
    pub start_line: u32,
    pub end_line: u32,
    pub closed: bool,
    pub content_range: Range,
    /// Leading blockquote prefix (e.g. `"> "`) stripped from body lines and re-applied on write.
    pub quote_prefix: String,
}

fn utf16_len(s: &str) -> u32 {
    s.encode_utf16().count() as u32
}

fn split_lines_preserve_ending(doc: &str) -> (Vec<&str>, &'static str) {
    let eol = if doc.contains("\r\n") { "\r\n" } else { "\n" };
    let lines: Vec<&str> = doc.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect();
    (lines, eol)
}

fn parse_blockquote_prefix(line: &str) -> (String, usize) {
    let bytes = line.as_bytes();
    let mut idx = 0;
    let mut prefix = String::new();
    loop {
        let save = idx;
        while idx < bytes.len() && (bytes[idx] == b' ' || bytes[idx] == b'\t') {
            idx += 1;
        }
        if idx < bytes.len() && bytes[idx] == b'>' {
            idx += 1;
            if idx < bytes.len() && (bytes[idx] == b' ' || bytes[idx] == b'\t') {
                idx += 1;
            }
            prefix.push_str(&line[save..idx]);
        } else {
            idx = save;
            break;
        }
    }
    (prefix, idx)
}

fn strip_blockquote_depth(line: &str, depth: usize) -> &str {
    let mut rest = line;
    for _ in 0..depth {
        let trimmed = rest.trim_start_matches([' ', '\t']);
        if let Some(after_gt) = trimmed.strip_prefix('>') {
            rest = after_gt
                .strip_prefix(' ')
                .or_else(|| after_gt.strip_prefix('\t'))
                .unwrap_or(after_gt);
        } else {
            break;
        }
    }
    rest
}

fn strip_optional_list_marker(s: &str) -> &str {
    let trimmed = s.trim_start_matches([' ', '\t']);
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2 && matches!(bytes[0], b'-' | b'+' | b'*') && matches!(bytes[1], b' ' | b'\t') {
        return trimmed[2..].trim_start_matches([' ', '\t']);
    }
    let digits = bytes.iter().take_while(|b| b.is_ascii_digit()).count();
    if digits > 0
        && bytes.len() > digits + 1
        && matches!(bytes[digits], b'.' | b')')
        && matches!(bytes[digits + 1], b' ' | b'\t')
    {
        return trimmed[digits + 2..].trim_start_matches([' ', '\t']);
    }
    trimmed
}

fn parse_opening_fence(line: &str) -> Option<(char, usize, String, String, usize)> {
    let (quote_prefix, after_quote) = parse_blockquote_prefix(line);
    let quote_depth = quote_prefix.bytes().filter(|&b| b == b'>').count();
    let rest = strip_optional_list_marker(&line[after_quote..]);
    let mut chars = rest.chars();
    let fence_char = chars.next()?;
    if fence_char != '`' && fence_char != '~' {
        return None;
    }
    let fence_len = rest.chars().take_while(|&c| c == fence_char).count();
    if fence_len < 3 {
        return None;
    }
    let info_raw = &rest[fence_len..];
    if fence_char == '`' && info_raw.contains('`') {
        return None;
    }
    Some((fence_char, fence_len, info_raw.trim().to_string(), quote_prefix, quote_depth))
}

fn is_closing_fence(line: &str, fence_char: char, fence_len: usize, quote_depth: usize) -> bool {
    let rest = strip_blockquote_depth(line, quote_depth).trim_start_matches([' ', '\t']);
    if !rest.starts_with(fence_char) {
        return false;
    }
    let count = rest.chars().take_while(|&c| c == fence_char).count();
    count >= fence_len && rest[count..].trim().is_empty()
}

fn primary_language(info: &str) -> &str {
    info.split_whitespace().next().unwrap_or("")
}

/// Scans all fenced `mermaid` code blocks in a Markdown document.
pub fn scan_mermaid_fences(doc: &str) -> Vec<MermaidFence> {
    let (lines, _eol) = split_lines_preserve_ending(doc);
    if lines.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut i = 0usize;

    while i < lines.len() {
        let Some((fence_char, fence_len, info, quote_prefix, quote_depth)) = parse_opening_fence(lines[i]) else {
            i += 1;
            continue;
        };

        let mut body_lines = Vec::new();
        let mut close_line = None;
        for (j, line) in lines.iter().enumerate().skip(i + 1) {
            if is_closing_fence(line, fence_char, fence_len, quote_depth) {
                close_line = Some(j);
                break;
            }
            let body = if quote_depth > 0 { strip_blockquote_depth(line, quote_depth) } else { line };
            body_lines.push(body);
        }

        let is_mermaid = primary_language(&info).eq_ignore_ascii_case("mermaid");
        if let Some(close) = close_line {
            if is_mermaid {
                let text = body_lines.join("\n").trim_end_matches('\n').to_string();
                out.push(MermaidFence {
                    info,
                    text,
                    start_line: i as u32,
                    end_line: close as u32,
                    closed: true,
                    content_range: Range {
                        start: Position { line: (i + 1) as u32, character: 0 },
                        end: Position { line: close as u32, character: 0 },
                    },
                    quote_prefix,
                });
            }
            i = close + 1;
        } else {
            if is_mermaid {
                let last = lines.len() - 1;
                let last_col = utf16_len(lines[last]);
                let body_start = (i + 1).min(last);
                let start_col = if body_start == i { last_col } else { 0 };
                let text = body_lines.join("\n").trim_end_matches('\n').to_string();
                out.push(MermaidFence {
                    info,
                    text,
                    start_line: i as u32,
                    end_line: last as u32,
                    closed: false,
                    content_range: Range {
                        start: Position { line: body_start as u32, character: start_col },
                        end: Position { line: last as u32, character: last_col },
                    },
                    quote_prefix,
                });
            }
            break;
        }
    }

    out
}

/// Finds the Mermaid fence containing 0-based `line`, if any.
pub fn find_fence_at_line(fences: &[MermaidFence], line: u32) -> Option<&MermaidFence> {
    fences.iter().find(|f| line >= f.start_line && line <= f.end_line)
}

/// Locates a fence in `doc` matching an expected `start_line` or previous `expected_text`.
pub fn resolve_target_fence(doc: &str, start_line: Option<u32>, expected_text: Option<&str>) -> Option<MermaidFence> {
    let fences = scan_mermaid_fences(doc);
    if let Some(line) = start_line
        && let Some(exact) = fences.iter().find(|f| f.start_line == line)
    {
        return Some(exact.clone());
    }
    if let Some(prev) = expected_text {
        let norm = prev.replace("\r\n", "\n").trim_end_matches('\n').to_string();
        if let Some(by_text) = fences.iter().find(|f| f.text == norm) {
            return Some(by_text.clone());
        }
    }
    if fences.len() == 1 { Some(fences[0].clone()) } else { None }
}

/// Formats replacement text for `fence.content_range`, preserving document line endings and
/// blockquote prefix when the fence sits inside a blockquote.
pub fn build_fence_body_edit(doc: &str, fence: &MermaidFence, new_source: &str) -> TextEdit {
    let (_lines, eol) = split_lines_preserve_ending(doc);
    let cleaned = new_source.replace("\r\n", "\n").trim_end_matches('\n').to_string();
    let body = if cleaned.is_empty() {
        String::new()
    } else if fence.quote_prefix.is_empty() {
        cleaned.split('\n').collect::<Vec<_>>().join(eol)
    } else {
        cleaned
            .split('\n')
            .map(|l| format!("{}{}", fence.quote_prefix, l))
            .collect::<Vec<_>>()
            .join(eol)
    };

    let replacement = if fence.closed {
        if body.is_empty() { String::new() } else { format!("{body}{eol}") }
    } else if fence.content_range.start.line == fence.start_line {
        format!("{eol}{body}")
    } else {
        body
    };

    TextEdit { range: fence.content_range, text: replacement }
}

/// Produces a short human-readable summary label for a Mermaid fence (for quick-pick lists).
pub fn fence_summary(fence: &MermaidFence) -> String {
    let first = fence
        .text
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with("%%"))
        .unwrap_or("(empty diagram)");
    format!("Line {}: {first}", fence.start_line + 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn apply_edit_to_string(doc: &str, edit: &TextEdit) -> String {
        let mut offsets = vec![0usize];
        for (idx, b) in doc.bytes().enumerate() {
            if b == b'\n' {
                offsets.push(idx + 1);
            }
        }
        let pos_to_byte = |pos: Position| -> usize {
            let line_start = offsets[pos.line as usize];
            let line_end = offsets.get(pos.line as usize + 1).copied().unwrap_or(doc.len());
            let line_str = &doc[line_start..line_end];
            let mut u16_acc = 0u32;
            for (byte_i, ch) in line_str.char_indices() {
                if u16_acc >= pos.character {
                    return line_start + byte_i;
                }
                u16_acc += ch.len_utf16() as u32;
            }
            line_start + line_str.len()
        };
        let from = pos_to_byte(edit.range.start);
        let to = pos_to_byte(edit.range.end);
        format!("{}{}{}", &doc[..from], edit.text, &doc[to..])
    }

    #[test]
    fn scans_only_mermaid_fences_with_exact_ranges() {
        let doc = "# Doc\n\n```ts\nconst x = 1;\n```\n\n```mermaid\nflowchart LR\n  A --> B\n```\n";
        let fences = scan_mermaid_fences(doc);
        assert_eq!(fences.len(), 1);
        assert_eq!(fences[0].start_line, 6);
        assert_eq!(fences[0].end_line, 9);
        assert_eq!(fences[0].text, "flowchart LR\n  A --> B");
        assert_eq!(
            fences[0].content_range,
            Range { start: Position { line: 7, character: 0 }, end: Position { line: 9, character: 0 } }
        );
    }

    #[test]
    fn applies_edit_cleanly_on_normal_and_empty_fences() {
        let doc = "# Doc\n```mermaid\nflowchart LR\n  A --> B\n```\nTail\n";
        let fence = &scan_mermaid_fences(doc)[0];
        let edit = build_fence_body_edit(doc, fence, "flowchart TD\n  A --> C\n  C --> D");
        let next = apply_edit_to_string(doc, &edit);
        assert_eq!(next, "# Doc\n```mermaid\nflowchart TD\n  A --> C\n  C --> D\n```\nTail\n");

        let empty_doc = "```mermaid\n```\n";
        let empty_fence = &scan_mermaid_fences(empty_doc)[0];
        let insert_edit = build_fence_body_edit(empty_doc, empty_fence, "flowchart LR\n  X --> Y");
        assert_eq!(apply_edit_to_string(empty_doc, &insert_edit), "```mermaid\nflowchart LR\n  X --> Y\n```\n");
    }

    #[test]
    fn preserves_blockquote_prefix_and_crlf() {
        let doc = "> ```mermaid\r\n> flowchart LR\r\n>   A --> B\r\n> ```\r\n";
        let fence = &scan_mermaid_fences(doc)[0];
        assert_eq!(fence.text, "flowchart LR\n  A --> B");
        let edit = build_fence_body_edit(doc, fence, "flowchart TD\n  A --> Z");
        assert_eq!(apply_edit_to_string(doc, &edit), "> ```mermaid\r\n> flowchart TD\r\n>   A --> Z\r\n> ```\r\n");
    }

    #[test]
    fn resolves_moved_fence_by_previous_content_when_lines_shifted() {
        let doc = "Intro\nNew line\n```mermaid\nflowchart LR\n  A --> B\n```\n";
        let resolved = resolve_target_fence(doc, Some(0), Some("flowchart LR\n  A --> B")).unwrap();
        assert_eq!(resolved.start_line, 2);
        assert_eq!(resolved.end_line, 5);
    }
}
