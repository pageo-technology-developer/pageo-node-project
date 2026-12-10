const test = require("node:test");
const assert = require("node:assert/strict");
const {
  hasMeaningfulChanges,
  draftText,
  preferenceHash,
  scopeKey
} = require("../pageo/services/feedbackMemoryService");

test("ignores whitespace, punctuation, capitalization, and HTML formatting", () => {
  const original = { subject: "HELLO!", body: { content: "<p>Hello, Jane!</p><p>Thanks.</p>" } };
  const edited = { subject: "hello", body: { content: "hello jane<br>THANKS" } };
  assert.equal(hasMeaningfulChanges(original, edited), false);
});

test("detects semantic wording and CTA changes", () => {
  const original = { subject: "Hello", body: { content: "Would you like a phone call?" } };
  const edited = { subject: "Hello", body: { content: "Can we schedule a technical meeting?" } };
  assert.equal(hasMeaningfulChanges(original, edited), true);
});

test("extracts comparable text without retaining markup", () => {
  assert.equal(draftText({ subject: "S", body: { content: "<p>A &amp; B</p>" } }), "Subject: S\n\nA & B");
});

test("stable preference keys deduplicate paraphrased summaries", () => {
  assert.equal(
    preferenceHash("Keep introductions brief.", "introduction.short"),
    preferenceHash("User prefers shorter introductions.", "introduction.short")
  );
});

test("scope keys isolate contact, company, and agent", () => {
  assert.equal(scopeKey({ agent: "a@x.com", contactId: 1, companyId: 2 }), "agent:a@x.com|contact:1|company:2");
});
