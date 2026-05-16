/**
 * Unit tests for ctx-manager core helpers.
 * Run: node test/core.test.js
 */

// ── Re-implement the pure helpers (same logic as ext/ctx-manager.ts) ──

function getRole(entry) {
  const roles = ["user", "assistant", "system", "tool_call", "tool_result"];

  if (roles.includes(entry.type)) return entry.type;

  if (entry.type === "custom" && entry.customType && entry.customType !== "custom") {
    return entry.customType;
  }
  if (entry.role && roles.includes(entry.role)) return entry.role;

  const nestedMsg = entry.message;
  if (nestedMsg && typeof nestedMsg === "object") {
    if (typeof nestedMsg.role === "string" && roles.includes(nestedMsg.role)) {
      return nestedMsg.role;
    }
  }

  const data = entry.data;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const dataMsg = data.message;
    if (dataMsg && typeof dataMsg === "object") {
      if (typeof dataMsg.role === "string" && roles.includes(dataMsg.role)) {
        return dataMsg.role;
      }
    }
    for (const key of ["role", "type", "customType", "kind", "actor"]) {
      const val = data[key];
      if (typeof val === "string" && roles.includes(val)) return val;
    }
  }

  return "custom";
}

function getText(entry) {
  if (typeof entry.content === "string") return entry.content;

  if (Array.isArray(entry.content)) {
    return entry.content.map(part => {
      if (typeof part === "string") return part;
      if (part?.text) return part.text;
      if (part?.content) return part.content;
      return "";
    }).filter(Boolean).join(" ");
  }

  const nestedMsg = entry.message;
  if (nestedMsg && typeof nestedMsg === "object") {
    if (typeof nestedMsg.content === "string") return nestedMsg.content;
    if (typeof nestedMsg.text === "string") return nestedMsg.text;
    if (Array.isArray(nestedMsg.content)) {
      return nestedMsg.content.map(part => {
        if (typeof part === "string") return part;
        if (part?.text) return part.text;
        if (part?.content) return part.content;
        return "";
      }).filter(Boolean).join(" ");
    }
    return JSON.stringify(nestedMsg);
  }

  if (typeof entry.data === "string") return entry.data;

  if (entry.data && typeof entry.data === "object") {
    const data = entry.data;
    if (typeof data.content === "string") return data.content;
    if (typeof data.text === "string") return data.text;
    if (typeof data.message === "string") return data.message;
    if (data.message && typeof data.message === "object") {
      if (typeof data.message.content === "string") return data.message.content;
      if (typeof data.message.text === "string") return data.message.text;
      if (Array.isArray(data.message.content)) {
        return data.message.content.map(part => {
          if (typeof part === "string") return part;
          if (part?.text) return part.text;
          if (part?.content) return part.content;
          return "";
        }).filter(Boolean).join(" ");
      }
    }
    if (Array.isArray(data.content)) {
      return data.content.map(part => {
        if (typeof part === "string") return part;
        if (part?.text) return part.text;
        if (part?.content) return part.content;
        return "";
      }).filter(Boolean).join(" ");
    }
    return JSON.stringify(data);
  }

  if (typeof entry.text === "string") return entry.text;
  if (typeof entry.message === "string") return entry.message;

  return "";
}

function getPreview(entry, maxLen = 120) {
  let text = getText(entry);
  text = text.replace(/\s+/g, " ").trim();
  if (text.length > maxLen) text = text.slice(0, maxLen - 3) + "...";
  if (text) return text;
  try {
    const raw = JSON.stringify(entry);
    if (raw && raw !== "{}") {
      const hint = raw.replace(/\s+/g, " ").trim();
      if (hint.length > maxLen) return hint.slice(0, maxLen - 3) + "...";
      return hint;
    }
  } catch { /* ignore */ }
  return "(no preview)";
}

function applyFilteredBranch(sessionManager, filtered) {
  const sm = sessionManager;
  if (!sm) return false;

  if (typeof sm.setBranch === "function") {
    try { return !!sm.setBranch(filtered); } catch { /* ignore */ }
  }
  if (typeof sm.replaceBranch === "function") {
    try { return !!sm.replaceBranch(filtered); } catch { /* ignore */ }
  }
  if (typeof sm.updateBranch === "function") {
    try { return !!sm.updateBranch(filtered); } catch { /* ignore */ }
  }
  if (typeof sm.splice === "function") {
    try { sm.splice(0, sm.length, ...filtered); return true; } catch { /* ignore */ }
  }
  if (sm.branch !== undefined) {
    try { sm.branch = filtered; return true; } catch { /* ignore */ }
  }
  if (sm.entries !== undefined) {
    try { sm.entries = filtered; return true; } catch { /* ignore */ }
  }

  return false;
}

function findPairedIndex(branch, targetIndex, targetRole) {
  if (targetRole === "user") {
    for (let i = targetIndex + 1; i < branch.length; i++) {
      const role = getRole(branch[i]);
      if (role === "tool_call" || role === "tool_result") return -1;
      if (role === "assistant") return i;
    }
  } else if (targetRole === "assistant") {
    for (let i = targetIndex - 1; i >= 0; i--) {
      const role = getRole(branch[i]);
      if (role === "tool_call" || role === "tool_result") return -1;
      if (role === "user") return i;
    }
  }
  return -1;
}

// ── Test harness ──

let passed = 0;
let failed = 0;

function assertEq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`  ✗ ${label}\n    expected: ${e}\n    actual:   ${a}`);
    failed++;
  } else {
    console.log(`  ✓ ${label}`);
    passed++;
  }
}

// ── Tests ──

console.log("\n=== getRole ===");
assertEq(getRole({ type: "user", content: "hi" }), "user", "direct type: user");
assertEq(getRole({ type: "assistant", content: "hi" }), "assistant", "direct type: assistant");
assertEq(getRole({ type: "system", content: "sys" }), "system", "direct type: system");
assertEq(getRole({ type: "tool_call", content: {} }), "tool_call", "direct type: tool_call");
assertEq(getRole({ type: "custom", customType: "user", data: {} }), "user", "customType: user");
assertEq(getRole({ type: "message", message: { role: "assistant", content: "hi" } }), "assistant", "nested message role: assistant");
assertEq(getRole({ type: "custom", data: { message: { role: "user" } } }), "user", "data.message.role: user");
assertEq(getRole({ type: "custom", data: { role: "system" } }), "system", "data.role: system");
assertEq(getRole({ type: "custom", data: { type: "assistant" } }), "assistant", "data.type: assistant");
assertEq(getRole({ type: "custom", data: { kind: "tool_result" } }), "tool_result", "data.kind: tool_result");
assertEq(getRole({ type: "unknown" }), "custom", "unknown falls back to custom");

console.log("\n=== getText ===");
assertEq(getText({ content: "hello" }), "hello", "direct content string");
assertEq(getText({ content: [{ text: "part1" }, { text: "part2" }] }), "part1 part2", "array content parts");
assertEq(getText({ type: "message", message: { content: "nested text" } }), "nested text", "nested message content");
assertEq(getText({ type: "message", message: { content: [{ text: "a" }, { text: "b" }] } }), "a b", "nested message array content");
assertEq(getText({ data: { content: "data content" } }), "data content", "data.content string");
assertEq(getText({ data: { message: { content: "deep" } } }), "deep", "data.message.content");
assertEq(getText({ text: "top-level text" }), "top-level text", "entry.text");
assertEq(getText({ message: "top-level message" }), "top-level message", "entry.message string");
assertEq(getText({}), "", "empty entry returns empty");

console.log("\n=== getPreview ===");
assertEq(getPreview({ content: "short" }), "short", "short text unchanged");
assertEq(getPreview({ content: "a".repeat(200) }), "a".repeat(117) + "...", "long text truncated");
assertEq(getPreview({}), "(no preview)", "empty entry fallback");

console.log("\n=== findPairedIndex ===");
const branch = [
  { type: "user", content: "q1" },
  { type: "assistant", content: "a1" },
  { type: "user", content: "q2" },
  { type: "tool_call", content: {} },
  { type: "tool_result", content: {} },
  { type: "assistant", content: "a2" },
];
assertEq(findPairedIndex(branch, 0, "user"), 1, "user finds next assistant");
assertEq(findPairedIndex(branch, 1, "assistant"), 0, "assistant finds previous user");
assertEq(findPairedIndex(branch, 2, "user"), -1, "user stops at tool_call boundary");
assertEq(findPairedIndex(branch, 5, "assistant"), -1, "assistant aborts at tool_result boundary");

console.log("\n=== applyFilteredBranch ===");
assertEq(
  applyFilteredBranch({ setBranch: (b) => b.length === 2 }, [{}, {}]),
  true,
  "setBranch works"
);
assertEq(
  applyFilteredBranch({ replaceBranch: (b) => b.length === 2 }, [{}, {}]),
  true,
  "replaceBranch works"
);
assertEq(
  applyFilteredBranch({ updateBranch: (b) => b.length === 2 }, [{}, {}]),
  true,
  "updateBranch works"
);
assertEq(
  applyFilteredBranch({ splice: () => {}, length: 3 }, [{}, {}]),
  true,
  "splice works"
);
assertEq(
  applyFilteredBranch({ branch: [] }, [{}, {}]),
  true,
  "property branch works"
);
assertEq(
  applyFilteredBranch({ entries: [] }, [{}, {}]),
  true,
  "property entries works"
);
assertEq(
  applyFilteredBranch(null, [{}, {}]),
  false,
  "null sessionManager fails"
);
assertEq(
  applyFilteredBranch({}, [{}, {}]),
  false,
  "no matching API fails"
);

// ── Summary ──
console.log(`\n${"=".repeat(40)}`);
console.log(`Results: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
console.log("All tests passed!");
