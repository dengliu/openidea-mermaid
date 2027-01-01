//! OpenIDEA Mermaid Visual Editor plugin (`dengliu.mermaid`).
//!
//! Launches a full visual Mermaid 12.4.1 editor in an OpenIDEA modal dialog for any
//! fenced ```` ```mermaid ```` block in Markdown (triggered from Live Preview / Preview Only
//! via `menu = "markdown.codeBlock"`, or from Source / Split via CodeLens, context menu,
//! or editor title toolbar), and applies edits back to the exact Markdown fence via
//! `TextEditor::apply_edits` as a normal undoable edit.

pub mod fences;

use crate::fences::{
    CodeBlockArg, JsonPosition, JsonRange, MermaidFence, build_fence_body_edit_with_prefix,
    fence_summary, find_fence_at_line, resolve_target_fence, scan_mermaid_fences,
};
use openidea_plugin::language_features::{CodeLens, Document as LangDoc, LanguageFeatures};
use openidea_plugin::views::{View, ViewEvent, Viewport, Views};
use openidea_plugin::{
    Context, Error, Invocation, NotificationLevel, PickItem, Plugin, Position, Range, TextEdit,
    host, register_plugin,
};
use serde::{Deserialize, Serialize};

const DIALOG_ID: &str = "diagram-editor";
const CMD_EDIT_DIAGRAM: &str = "edit-diagram";
const CMD_INSERT_DIAGRAM: &str = "insert-diagram";

const STARTER_MERMAID: &str = "flowchart LR\n  Client[Client] --> Service[Service]\n  Service --> Store[(Database)]";

#[derive(Clone, Debug)]
struct DialogSession {
    path: String,
    start_line: u32,
    end_line: u32,
    line_prefix: String,
    source: String,
    read_only: bool,
    view_mode: String,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum HostToWeb<'a> {
    Init {
        source: &'a str,
        path: &'a str,
        #[serde(rename = "startLine")]
        start_line: u32,
        #[serde(rename = "endLine")]
        end_line: u32,
        #[serde(rename = "readOnly")]
        read_only: bool,
        #[serde(rename = "viewMode")]
        view_mode: &'a str,
    },
    Applied {
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        version: Option<u64>,
        #[serde(rename = "startLine", skip_serializing_if = "Option::is_none")]
        start_line: Option<u32>,
        #[serde(rename = "endLine", skip_serializing_if = "Option::is_none")]
        end_line: Option<u32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum WebToHost {
    Ready,
    Apply {
        source: String,
    },
    Close,
}

#[derive(Default)]
pub struct MermaidPlugin {
    session: Option<DialogSession>,
}

impl MermaidPlugin {
    fn open_dialog_for_session(&mut self, session: DialogSession) -> Result<(), Error> {
        let init_msg = Self::serialize_init(&session);
        self.session = Some(session);
        host::reveal_view(DIALOG_ID)?;
        // Also post immediately if the dialog page is already loaded; the page also sends `ready`.
        let _ = host::post_view_message(DIALOG_ID, &init_msg);
        Ok(())
    }

    fn serialize_init(session: &DialogSession) -> String {
        serde_json::to_string(&HostToWeb::Init {
            source: &session.source,
            path: &session.path,
            start_line: session.start_line,
            end_line: session.end_line,
            read_only: session.read_only,
            view_mode: &session.view_mode,
        })
        .unwrap_or_else(|_| r#"{"type":"init","source":"","path":"","startLine":0,"endLine":0,"readOnly":false,"viewMode":"live"}"#.into())
    }

    fn open_from_arg(&mut self, raw_arg: &str, ctx: &Invocation) -> Result<bool, Error> {
        let Ok(arg) = serde_json::from_str::<CodeBlockArg>(raw_arg) else {
            return Ok(false);
        };
        let path = arg
            .path
            .or_else(|| ctx.editor().map(|e| e.path()))
            .unwrap_or_default();
        let view_mode = arg.view_mode.unwrap_or_else(|| "live".into());
        let has_exact_range =
            arg.start_line.is_some() && arg.end_line.is_some() && arg.content_range.is_some();

        // API 1.28 contract: `startLine`, `endLine`, `contentRange`, and `linePrefix` are `null`
        // when the IDE cannot identify the block's exact lines. Open read-only and never write.
        if !has_exact_range {
            let source = arg.text.unwrap_or_default();
            self.open_dialog_for_session(DialogSession {
                path,
                start_line: 0,
                end_line: 0,
                line_prefix: String::new(),
                source,
                read_only: true,
                view_mode,
            })?;
            return Ok(true);
        }

        let read_only = arg.read_only.unwrap_or(false);
        let mut source = arg.text.unwrap_or_default();
        let mut start_line = arg.start_line.unwrap_or(0);
        let mut end_line = arg.end_line.unwrap_or(start_line);
        let mut line_prefix = arg.line_prefix.unwrap_or_default();

        if let Some(editor) = ctx.editor()
            && let Ok(doc) = editor.document()
            && let Some(fence) = resolve_target_fence(&doc.text, Some(start_line), Some(&source))
        {
            source = fence.text;
            start_line = fence.start_line;
            end_line = fence.end_line;
            if line_prefix.is_empty() && !fence.line_prefix.is_empty() {
                line_prefix = fence.line_prefix;
            }
        }

        self.open_dialog_for_session(DialogSession {
            path,
            start_line,
            end_line,
            line_prefix,
            source,
            read_only,
            view_mode,
        })?;
        Ok(true)
    }

    fn open_from_active_editor(&mut self, ctx: &Invocation) -> Result<(), Error> {
        let Some(editor) = ctx.editor() else {
            let _ = host::notify(
                NotificationLevel::Info,
                "Mermaid Visual Editor",
                "Open a Markdown file containing a ```mermaid code block first.",
            );
            return Ok(());
        };
        let path = editor.path();
        let doc = editor.document()?;
        let fences = scan_mermaid_fences(&doc.text);
        if fences.is_empty() {
            let _ = host::notify(
                NotificationLevel::Info,
                "No Mermaid blocks found",
                "This file has no ```mermaid code blocks. Run \"Insert Mermaid Diagram\" to add one.",
            );
            return Ok(());
        }

        let caret_line = editor
            .selections()
            .ok()
            .and_then(|s| s.first().map(|r| r.start.line));

        let chosen: Option<MermaidFence> = if let Some(line) = caret_line
            && let Some(at_caret) = find_fence_at_line(&fences, line)
        {
            Some(at_caret.clone())
        } else if fences.len() == 1 {
            Some(fences[0].clone())
        } else {
            let items: Vec<PickItem> = fences
                .iter()
                .enumerate()
                .map(|(idx, f)| PickItem {
                    key: idx.to_string(),
                    label: fence_summary(f),
                    description: Some(format!("Lines {}–{}", f.start_line + 1, f.end_line + 1)),
                })
                .collect();
            match host::pick("Select a Mermaid diagram to edit", &items)? {
                Some(picked) => picked.parse::<usize>().ok().and_then(|i| fences.get(i)).cloned(),
                None => None,
            }
        };

        if let Some(fence) = chosen {
            self.open_dialog_for_session(DialogSession {
                path,
                start_line: fence.start_line,
                end_line: fence.end_line,
                line_prefix: fence.line_prefix,
                source: fence.text,
                read_only: false,
                view_mode: "source".into(),
            })?;
        }
        Ok(())
    }

    fn insert_starter_diagram(&mut self, ctx: &Invocation) -> Result<(), Error> {
        let Some(editor) = ctx.editor() else {
            let _ = host::notify(
                NotificationLevel::Info,
                "Mermaid Visual Editor",
                "Open a Markdown file to insert a Mermaid diagram.",
            );
            return Ok(());
        };
        let path = editor.path();
        let doc = editor.document()?;
        let insert_pos = editor
            .selections()
            .ok()
            .and_then(|s| s.first().map(|r| r.end))
            .unwrap_or(Position { line: 0, character: 0 });
        let prefix = if insert_pos.character == 0 { "\n" } else { "\n\n" };
        let snippet = format!("{prefix}```mermaid\n{STARTER_MERMAID}\n```\n");
        let edit = TextEdit {
            range: Range { start: insert_pos, end: insert_pos },
            text: snippet,
        };
        let _ = editor.apply_edits(doc.version, &[edit])?;

        // Re-scan to capture the exact line coordinates of the newly inserted fence.
        let updated = editor.document()?;
        let start_hint = insert_pos.line + if insert_pos.character == 0 { 1 } else { 2 };
        let fence = resolve_target_fence(&updated.text, Some(start_hint), Some(STARTER_MERMAID));
        let (start_line, end_line, line_prefix) = fence
            .map(|f| (f.start_line, f.end_line, f.line_prefix))
            .unwrap_or((start_hint, start_hint + 4, String::new()));

        self.open_dialog_for_session(DialogSession {
            path,
            start_line,
            end_line,
            line_prefix,
            source: STARTER_MERMAID.into(),
            read_only: false,
            view_mode: "source".into(),
        })
    }

    fn apply_source_to_editor(&mut self, new_source: &str, ctx: &Invocation) -> Result<(), Error> {
        let Some(session) = self.session.clone() else {
            self.post_applied_error("No active Mermaid block session.");
            return Ok(());
        };
        if session.read_only {
            self.post_applied_error("This Mermaid block is read-only.");
            return Ok(());
        }
        let Some(editor) = ctx.editor() else {
            self.post_applied_error("The Markdown editor is no longer active.");
            return Ok(());
        };
        if !session.path.is_empty() && editor.path() != session.path {
            self.post_applied_error("Active editor changed before edits could be applied.");
            return Ok(());
        }

        let doc = editor.document()?;
        let Some(fence) = resolve_target_fence(&doc.text, Some(session.start_line), Some(&session.source)) else {
            self.post_applied_error("Could not locate the target ```mermaid code block in the document.");
            return Ok(());
        };

        let prefix = if !session.line_prefix.is_empty() {
            session.line_prefix.as_str()
        } else {
            fence.line_prefix.as_str()
        };
        let edit = build_fence_body_edit_with_prefix(&doc.text, &fence, new_source, prefix);
        match editor.apply_edits(doc.version, &[edit]) {
            Ok(new_version) => {
                let normalized = new_source.replace("\r\n", "\n").trim_end_matches('\n').to_string();
                let line_count = if normalized.is_empty() { 0 } else { normalized.lines().count() as u32 };
                let new_end_line = if fence.closed {
                    fence.start_line + line_count + 1
                } else {
                    fence.start_line + line_count
                };
                self.session = Some(DialogSession {
                    start_line: fence.start_line,
                    end_line: new_end_line,
                    source: normalized,
                    ..session
                });
                let msg = serde_json::to_string(&HostToWeb::Applied {
                    ok: true,
                    version: Some(new_version),
                    start_line: Some(fence.start_line),
                    end_line: Some(new_end_line),
                    error: None,
                })
                .unwrap_or_default();
                let _ = host::post_view_message(DIALOG_ID, &msg);
            }
            Err(err) => {
                self.post_applied_error(&format!("Failed to apply edit: {err}"));
            }
        }
        Ok(())
    }

    fn post_applied_error(&self, message: &str) {
        let msg = serde_json::to_string(&HostToWeb::Applied {
            ok: false,
            version: None,
            start_line: None,
            end_line: None,
            error: Some(message.to_string()),
        })
        .unwrap_or_default();
        let _ = host::post_view_message(DIALOG_ID, &msg);
    }
}

impl Plugin for MermaidPlugin {
    fn activate(&mut self, _ctx: &Context) -> Result<(), Error> {
        Ok(())
    }

    fn run_command(&mut self, command: &str, ctx: &Invocation, arg: Option<&str>) -> Result<Option<String>, Error> {
        match command {
            CMD_EDIT_DIAGRAM => {
                if let Some(raw_arg) = arg
                    && self.open_from_arg(raw_arg, ctx)?
                {
                    return Ok(None);
                }
                self.open_from_active_editor(ctx)?;
                Ok(None)
            }
            CMD_INSERT_DIAGRAM => {
                self.insert_starter_diagram(ctx)?;
                Ok(None)
            }
            other => Err(Error::Invalid(format!("unknown command: {other}"))),
        }
    }
}

impl Views for MermaidPlugin {
    fn render(&mut self, _view: &str, _viewport: Option<Viewport>, _ctx: &Invocation) -> Result<View, Error> {
        Ok(View::message("Mermaid Visual Editor"))
    }

    fn handle(&mut self, view: &str, event: ViewEvent, ctx: &Invocation) -> Result<(), Error> {
        if view != DIALOG_ID {
            return Ok(());
        }
        if event.closed() {
            self.session = None;
            return Ok(());
        }
        if let ViewEvent::Message(raw) = event {
            let Ok(msg) = serde_json::from_str::<WebToHost>(&raw) else {
                return Ok(());
            };
            match msg {
                WebToHost::Ready => {
                    if let Some(session) = &self.session {
                        let init_msg = Self::serialize_init(session);
                        let _ = host::post_view_message(DIALOG_ID, &init_msg);
                    }
                }
                WebToHost::Apply { source } => {
                    self.apply_source_to_editor(&source, ctx)?;
                }
                WebToHost::Close => {
                    self.session = None;
                }
            }
        }
        Ok(())
    }
}

impl LanguageFeatures for MermaidPlugin {
    fn code_lenses(&mut self, doc: &LangDoc) -> Vec<CodeLens> {
        if !doc.language.eq_ignore_ascii_case("markdown") {
            return Vec::new();
        }
        scan_mermaid_fences(&doc.text)
            .into_iter()
            .map(|fence| {
                let payload = CodeBlockArg {
                    path: Some(doc.path.clone()),
                    language: Some("mermaid".into()),
                    info: Some(fence.info),
                    text: Some(fence.text),
                    start_line: Some(fence.start_line),
                    end_line: Some(fence.end_line),
                    content_range: Some(JsonRange {
                        start: JsonPosition {
                            line: fence.content_range.start.line,
                            character: fence.content_range.start.character,
                        },
                        end: JsonPosition {
                            line: fence.content_range.end.line,
                            character: fence.content_range.end.character,
                        },
                    }),
                    line_prefix: Some(fence.line_prefix),
                    read_only: Some(false),
                    view_mode: Some("source".into()),
                };
                CodeLens {
                    range: Range {
                        start: Position { line: fence.start_line, character: 0 },
                        end: Position { line: fence.start_line, character: 0 },
                    },
                    title: "Edit diagram visually".into(),
                    command: CMD_EDIT_DIAGRAM.into(),
                    argument: serde_json::to_string(&payload).ok(),
                }
            })
            .collect()
    }
}

register_plugin!(MermaidPlugin, views, language_features);

#[cfg(test)]
mod tests {
    use super::*;
    use openidea_plugin::mock::MockHost;

    #[test]
    fn code_lenses_emits_one_lens_per_mermaid_fence() {
        let mut plugin = MermaidPlugin::default();
        let doc = LangDoc {
            path: "/work/docs/arch.md".into(),
            language: "markdown".into(),
            version: 1,
            text: "# Arch\n\n```ts\nconst x = 1;\n```\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\n```mermaid\nsequenceDiagram\n  Alice->>Bob: Hi\n```\n".into(),
        };
        let lenses = plugin.code_lenses(&doc);
        assert_eq!(lenses.len(), 2);
        assert_eq!(lenses[0].range.start.line, 6);
        assert_eq!(lenses[1].range.start.line, 11);
        let arg0: CodeBlockArg = serde_json::from_str(lenses[0].argument.as_deref().unwrap()).unwrap();
        assert_eq!(arg0.start_line, Some(6));
        assert_eq!(arg0.end_line, Some(9));
        assert_eq!(arg0.text.as_deref(), Some("flowchart LR\n  A --> B"));
    }

    #[test]
    fn edit_diagram_from_markdown_code_block_applies_edit_to_exact_fence() {
        let host = MockHost::install().with_capabilities(&["editor.read", "editor.write"]);
        let initial = [
            "# Architecture",
            "",
            "```ts",
            "export const ok = true;",
            "```",
            "",
            "```mermaid",
            "flowchart LR",
            "  First[First] --> Second[Second]",
            "```",
            "",
            "```mermaid",
            "flowchart TD",
            "  Alpha[Alpha] --> Beta[Beta]",
            "```",
            "",
        ]
        .join("\n");
        host.open_editor("/work/docs/architecture.md", "markdown", &initial, &[(0, 0, 0, 0)]);

        let mut plugin = MermaidPlugin::default();
        let ctx = host.invocation();
        let menu_arg = serde_json::json!({
            "path": "/work/docs/architecture.md",
            "language": "mermaid",
            "info": "mermaid",
            "text": "flowchart TD\n  Alpha[Alpha] --> Beta[Beta]",
            "startLine": 11,
            "endLine": 14,
            "contentRange": { "start": { "line": 12, "character": 0 }, "end": { "line": 14, "character": 0 } },
            "linePrefix": "",
            "readOnly": false,
            "viewMode": "live"
        })
        .to_string();

        plugin.run_command(CMD_EDIT_DIAGRAM, &ctx, Some(&menu_arg)).unwrap();
        assert_eq!(host.revealed_views(), vec![DIALOG_ID.to_string()]);

        plugin
            .handle(DIALOG_ID, ViewEvent::Message(r#"{"type":"ready"}"#.into()), &ctx)
            .unwrap();
        let messages = host.view_messages();
        let last_init: serde_json::Value = serde_json::from_str(&messages.last().unwrap().1).unwrap();
        assert_eq!(last_init["type"], "init");
        assert_eq!(last_init["source"], "flowchart TD\n  Alpha[Alpha] --> Beta[Beta]");
        assert_eq!(last_init["startLine"], 11);

        let updated_mermaid = "---\nconfig:\n  layout: grid\n---\nflowchart LR\n  Alpha[Alpha] --> Gamma[Gamma]";
        let apply_msg = serde_json::json!({ "type": "apply", "source": updated_mermaid }).to_string();
        plugin.handle(DIALOG_ID, ViewEvent::Message(apply_msg), &ctx).unwrap();

        let applied: serde_json::Value = serde_json::from_str(&host.view_messages().last().unwrap().1).unwrap();
        assert_eq!(applied["type"], "applied");
        assert_eq!(applied["ok"], true);

        let next_doc = host.editor_text();
        assert!(next_doc.contains("export const ok = true;"));
        assert!(next_doc.contains("First[First] --> Second[Second]"));
        assert!(next_doc.contains("layout: grid"));
        assert!(next_doc.contains("Alpha[Alpha] --> Gamma[Gamma]"));
        assert!(!next_doc.contains("Beta[Beta]"));
    }

    #[test]
    fn insert_diagram_inserts_starter_fence_and_reveals_dialog() {
        let host = MockHost::install().with_capabilities(&["editor.read", "editor.write"]);
        host.open_editor("/work/docs/new.md", "markdown", "# Notes\n", &[(1, 0, 1, 0)]);

        let mut plugin = MermaidPlugin::default();
        let ctx = host.invocation();
        plugin.run_command(CMD_INSERT_DIAGRAM, &ctx, None).unwrap();

        assert_eq!(host.revealed_views(), vec![DIALOG_ID.to_string()]);
        let doc = host.editor_text();
        assert!(doc.contains("```mermaid\nflowchart LR"));
        assert!(doc.contains("Client[Client] --> Service[Service]"));
    }

    #[test]
    fn edit_diagram_preserves_line_prefix_for_blockquote_and_list_fences() {
        let host = MockHost::install().with_capabilities(&["editor.read", "editor.write"]);
        let initial = [
            "# Notes",
            "",
            "> - ```mermaid",
            ">   flowchart LR",
            ">     A[A] --> B[B]",
            ">   ```",
            "",
        ]
        .join("\n");
        host.open_editor("/work/docs/notes.md", "markdown", &initial, &[(0, 0, 0, 0)]);

        let mut plugin = MermaidPlugin::default();
        let ctx = host.invocation();
        let menu_arg = serde_json::json!({
            "path": "/work/docs/notes.md",
            "language": "mermaid",
            "info": "mermaid",
            "text": "flowchart LR\n  A[A] --> B[B]",
            "startLine": 2,
            "endLine": 5,
            "contentRange": { "start": { "line": 3, "character": 0 }, "end": { "line": 5, "character": 0 } },
            "linePrefix": ">   ",
            "readOnly": false,
            "viewMode": "live"
        })
        .to_string();

        plugin.run_command(CMD_EDIT_DIAGRAM, &ctx, Some(&menu_arg)).unwrap();
        let apply_msg = serde_json::json!({
            "type": "apply",
            "source": "flowchart TD\n  A[Start] --> C[End]"
        })
        .to_string();
        plugin.handle(DIALOG_ID, ViewEvent::Message(apply_msg), &ctx).unwrap();

        let next_doc = host.editor_text();
        assert!(next_doc.contains("> - ```mermaid\n>   flowchart TD\n>     A[Start] --> C[End]\n>   ```"));
    }

    #[test]
    fn edit_diagram_treats_null_range_as_read_only_and_never_writes() {
        let host = MockHost::install().with_capabilities(&["editor.read", "editor.write"]);
        let initial = "```mermaid\nflowchart LR\n  A --> B\n```\n";
        host.open_editor("/work/docs/ambiguous.md", "markdown", initial, &[(0, 0, 0, 0)]);

        let mut plugin = MermaidPlugin::default();
        let ctx = host.invocation();
        let menu_arg = serde_json::json!({
            "path": "/work/docs/ambiguous.md",
            "language": "mermaid",
            "info": "mermaid",
            "text": "flowchart LR\n  A --> B",
            "startLine": null,
            "endLine": null,
            "contentRange": null,
            "linePrefix": null,
            "readOnly": false,
            "viewMode": "live"
        })
        .to_string();

        plugin.run_command(CMD_EDIT_DIAGRAM, &ctx, Some(&menu_arg)).unwrap();
        plugin.handle(DIALOG_ID, ViewEvent::Message(r#"{"type":"ready"}"#.into()), &ctx).unwrap();
        let init: serde_json::Value =
            serde_json::from_str(&host.view_messages().last().unwrap().1).unwrap();
        assert_eq!(init["readOnly"], true);

        let apply_msg = serde_json::json!({ "type": "apply", "source": "flowchart TD\n  X --> Y" }).to_string();
        plugin.handle(DIALOG_ID, ViewEvent::Message(apply_msg), &ctx).unwrap();
        let applied: serde_json::Value =
            serde_json::from_str(&host.view_messages().last().unwrap().1).unwrap();
        assert_eq!(applied["ok"], false);
        assert_eq!(host.editor_text(), initial);
    }
}
