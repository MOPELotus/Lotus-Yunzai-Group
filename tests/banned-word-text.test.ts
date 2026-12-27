import { expect, test } from "bun:test";
import { matchBannedWordRules } from "../banned-words.ts";
const signal = () => new AbortController().signal;
const rule = (matchType: number, penaltyType = 2) => ({ matchType, penaltyType });
test("snapshot text matching preserves exact/fuzzy/regex order and masks the original word", async () => {
  expect(await matchBannedWordRules({ bannedWords: { "禁止内容": rule(1) } }, "包含禁止内容", signal())).toBeUndefined();
  expect(await matchBannedWordRules({ bannedWords: { "禁止内容": rule(2) }, muteTime: "12" }, "包含禁止内容", signal()))
    .toEqual({ action: "mute", seconds: 12, preview: "禁止**" });
  expect(await matchBannedWordRules({ bannedWords: { "/^hello$/i": rule(3, 3), hello: rule(1, 1) } }, "hello", signal()))
    .toEqual({ action: "recall", seconds: 300, preview: "/^********" });
  expect(await matchBannedWordRules({ bannedWords: { "/^not$/": rule(3), hello: rule(1, 1) } }, "hello", signal()))
    .toEqual({ action: "kick", seconds: 300, preview: "he***" });
});
test("snapshot matcher preserves mute-zero fallback and skips media, malformed and excessive rules", async () => {
  const data = { bannedWords: { muted: rule(1), recalled: rule(1, 5) }, muteTime: 0 };
  expect(await matchBannedWordRules(data, "muted", signal())).toBeUndefined();
  expect(await matchBannedWordRules(data, "recalled", signal())).toEqual({ action: "recall", seconds: 0, preview: "re******" });
  expect(await matchBannedWordRules({ bannedWords: { "{image:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA}": rule(1) } }, "{image:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA}", signal())).toBeUndefined();
  expect(await matchBannedWordRules({ bannedWords: { "[": rule(3), hello: {} } }, "hello", signal())).toBeUndefined();
  expect(await matchBannedWordRules({ bannedWords: [] }, "hello", signal())).toBeUndefined();
  const rules = Object.fromEntries(Array.from({ length: 256 }, (_, i) => [`other-${i}`, rule(1)]));
  expect(await matchBannedWordRules({ bannedWords: { ...rules, hello: rule(1) } }, "hello", signal())).toBeUndefined();
});
test("snapshot matcher aborts and terminates pathological regex evaluation within its existing deadline", async () => {
  const aborted = new AbortController(); aborted.abort();
  expect(await matchBannedWordRules({ bannedWords: { hello: rule(1) } }, "hello", aborted.signal)).toBeUndefined();
  const text = "a".repeat(4000) + "!", start = performance.now();
  expect(await matchBannedWordRules({ bannedWords: { "(a+)+$": rule(3) } }, text, signal())).toBeUndefined();
  expect(performance.now() - start).toBeLessThan(1500);
  expect(await matchBannedWordRules({ bannedWords: { hello: rule(1) } }, "hello".repeat(1000), signal())).toBeUndefined();
});

test("legacy stored policy still gives earlier mixed-media rules priority over later text rules", async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os"), { join } = await import("node:path"), { pathToFileURL } = await import("node:url");
  const { createGroupBannedWords } = await import("../banned-words.ts");
  const { createManagedBlacklist } = await import("../managed-blacklist.ts");
  const directory = await mkdtemp(join(tmpdir(), "lotus-group-pure-words-"));
  try {
    const root = pathToFileURL(directory + "/"), lock = async () => ({ close() {} });
    await mkdir(join(directory, "data/group/banned-words"), { recursive: true });
    const data = { muteTime: 42, bannedWords: {
      "prefix{image:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA}suffix": rule(1, 3), prefixsuffix: rule(1, 2) } };
    await writeFile(join(directory, "data/group/banned-words/123.json"), JSON.stringify(data));
    const stored = createGroupBannedWords(root, lock, createManagedBlacklist(root, lock), signal());
    expect(await stored.policy.match(123, 456, "prefixsuffix")).toEqual(await matchBannedWordRules(data, "prefixsuffix", signal()));
    const found = await stored.policy.match(123, 456, "prefixsuffix", signal(), undefined, [
      { type: "text", text: "prefix" }, { type: "image", readMd5: async () => "A".repeat(32) }, { type: "text", text: "suffix" } ]);
    expect(found?.action).toBe("recall"); expect(found?.seconds).toBe(42);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
