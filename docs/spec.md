# Context-Manage: Conversation Context Management

## What

A skill + extension pair that lets the user and the agent remove individual messages from the current LLM context window, and optionally from persistent session history, to save tokens and fix context pollution (duplicate responses, wrong requests, etc.).

## Context

Today, PI (the platform) supports `ctx.compact()` to summarize context, but there is no fine-grained control: a user cannot say "remove my last message where I asked in Rust instead of Python" or "remove that duplicate response you sent." The agent has no tool to do this. The only workaround is restarting the session or manually editing the context outside PI.

The existing `context-workflow` extension uses `ctx.compact()` and `sessionManager.getBranch()` — we extend that pattern.

## Requirements

1. **List recent messages**: Show last N messages with index, role, and content preview.
2. **Remove by relative index**: Remove the N-th message from the end (e.g., last, 2nd last).
3. **Remove by role + content match**: Remove the most recent message by role (`user`/`assistant`) matching a content substring.
4. **Remove pairs**: Remove a complete user↔assistant exchange (useful "start over" pattern).
5. **Compact on demand**: Trigger `ctx.compact()` with custom instructions via natural language.
6. **History scope**: Default removes from active context only. Optionally remove from persistent session history too.
7. **Safety**: Never remove the current user instruction (the one asking to delete) unless explicitly confirmed. Never break tool-call pairs unilaterally.
8. **Confirmation**: Report what was removed, and if possible how many tokens were saved.

## Design

### Extension: `extensions/context-manage.ts`

**Tools:**
- `context_list` — list recent messages with metadata.
- `context_remove` — remove by `indexFromEnd`, `role`, and/or `contentMatch`. Option `fromHistory: boolean`.
- `context_compact` — compact context with custom instructions.

**Slash commands:**
- `/context list [n=10]`
- `/context remove last`
- `/context remove user <snippet>`
- `/context remove assistant <snippet>`
- `/context forget` — remove previous user↔assistant pair
- `/context compact`

**Implementation note:** Since the exact `ExtensionAPI` does not expose direct message removal APIs, we will implement removal by:
1. Reading `ctx.sessionManager.getBranch()`.
2. Filtering out the targeted entry(s).
3. Emitting a new session state via `pi.appendEntry("context-manage", { action: "remove", indices: [...] })`.
4. Relying on PI's session manager to respect the filtered branch, or documenting the limitation if the platform requires a reload.

If the platform supports direct removal in a future API version, the extension can be upgraded.

### Skill: `skills/context-manage/SKILL.md`

Teaches the agent to:
1. Parse user intent (e.g. "remove my last message", "forget that", "remove your duplicate snippet").
2. Call `context_list` first if the target is ambiguous.
3. Call `context_remove` with the right parameters.
4. Respect safety rules.
5. Report confirmation.

## Decisions

- **Default `fromHistory: false`**: Persistent history deletion is destructive. Users must opt in with "and from history too" or `fromHistory: true`.
- **Index from end**: Human-friendly. `0` = last message, `1` = 2nd last, etc.
- **Substring matching, not regex**: Simpler, safer, covers 95% of use cases.
- **Tool-call pair protection**: If a `tool_call` or `tool_result` message is targeted, remove the whole pair or refuse with explanation.

## Invariants

- The current user instruction (the one that triggered this skill) is never removed without explicit confirmation.
- System prompt messages are never removed by this tool.
- `tool_call` and `tool_result` messages are always kept as a pair.

## Error Behavior

- No match found → return error, suggest `context_list`.
- Ambiguous match (multiple messages match substring) → list candidates, ask user to pick.
- Attempt to remove current instruction → refuse, explain why.
- Attempt to remove protected entry (system, tool pair) → refuse, explain.

## Testing Strategy

- Manual test scenarios:
  1. User: "remove my last message" → verify last user message is gone.
  2. User: "remove your response about the duplicate snippet" → verify assistant message removed.
  3. User: "/context forget" → verify last user+assistant pair removed.
  4. User: "compact context, keep only the plan" → verify compact tool called with right instructions.

## Out of Scope

- Full-text search across entire history (only recent context window).
- Undo / restore removed messages.
- Token-counting estimates (depends on platform tokenizer; can be added later).
- Bulk regex-based removal.
