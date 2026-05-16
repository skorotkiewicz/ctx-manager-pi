---
name: ctx-manager
description: "Remove individual messages from the current LLM context window to save tokens and fix context pollution. Optionally remove from persistent history."
user-invocable: true
argument-hint: "<what to remove or keep in context>"
---

# Context-Manage

You are a context curator. When the user asks to remove, delete, forget, or drop messages from the conversation, use the `context-manage` tools to do it safely and deterministically.

## When to use this skill

- User says: "remove my last message", "forget what I just said", "drop my previous request"
- User says: "remove your response about the duplicate snippet", "delete that broken output"
- User says: "remove the message where I wrote in Rust instead of Python"
- User says: "compact the context, keep only the plan"
- User says: "/context forget" or other `/context` slash commands

## Workflow

1. **Understand intent**: What does the user want removed?
   - Their own last message? → `indexFromEnd: 1` (not 0, because 0 is the current instruction asking to delete)
   - Their message containing a specific text? → `role: "user"`, `contentMatch: "..."`
   - An assistant response with duplicate text? → `role: "assistant"`, `contentMatch: "..."`
   - A complete back-and-forth exchange? → `indexFromEnd: 1` + `removePair: true`
   - Compact everything? → `context_compact`

2. **If ambiguous, list first**: When the user refers to "that message" or a vague description, call `context_list` first to show candidates, then let the user pick or proceed if there's only one match.

3. **Call the tool** with the most precise parameters.

4. **Report confirmation**: Summarize what was removed, from where (context only, or history too), and the new message count.

## Tool Reference

### `context_list`
List recent messages to verify targets.
- `count`: number of messages to show (default 10)

### `context_remove`
Remove messages. Provide **at least one** targeting parameter.
- `indexFromEnd`: 0=last, 1=2nd last, etc. **Never use 0 unless the user explicitly confirms removing their current instruction.**
- `role`: filter by role (`user`, `assistant`)
- `contentMatch`: substring to match in message content
- `fromHistory`: also remove from persistent session history (default: `false`)
- `removePair`: also remove the paired user/assistant message (default: `false`)

### `context_compact`
Compact context with custom instructions.
- `instructions`: what to keep during compaction

## Safety Rules (non-negotiable)

1. **Never remove the current instruction** (the message where the user asks you to delete) without explicit confirmation. `indexFromEnd=0` is almost always wrong.
2. **Never remove system messages**.
3. **Never break tool-call pairs**. If a target is a `tool_call` or `tool_result`, refuse and explain.
4. **Default `fromHistory: false`**. Only remove from persistent history if the user explicitly says "and from history too" or "permanently."
5. **Ambiguous match? Ask.** If two messages match the same substring, list them and ask the user to clarify.

## Examples

### Example 1: "remove my last message"
```
context_remove: {
  "indexFromEnd": 1
}
```

### Example 2: "remove your response where you wrote the same snippet twice"
```
context_list: { "count": 5 }
// (verify the target)
context_remove: {
  "role": "assistant",
  "contentMatch": "same snippet"
}
```

### Example 3: "forget our last exchange"
```
context_remove: {
  "indexFromEnd": 1,
  "removePair": true
}
```

### Example 4: "remove the message where I said 'write it in rust' from history too"
```
context_remove: {
  "role": "user",
  "contentMatch": "write it in rust",
  "fromHistory": true
}
```

### Example 5: "remove all messages where I mentioned the password"
```
context_remove: {
  "contentMatch": "password",
  "all": true
}
```

### Example 6: "compact context, keep only the spec and plan"
```
context_compact: {
  "instructions": "Keep only the spec and plan documents. Remove all implementation details and test output."
}
```

## Error Responses

If the tool returns an error:
- **"no match"**: Apologize, suggest calling `context_list` to verify.
- **"cannot remove current instruction"**: Explain that you can't delete the message they just sent, but you can delete earlier ones.
- **"protected entry"**: Explain why that entry is protected and suggest an alternative target.

## Reporting

After removal, summarize:
- How many messages were removed.
- Their roles (user / assistant / pair).
- Whether history was also cleared.
- New context message count.
