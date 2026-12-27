import { expect, test } from "bun:test";
import { matchScreenedWordText, readScreenedWordSettings } from "../screened-words.ts";
const settings = readScreenedWordSettings({ enable: true, time: 32, replyText: "fixture response" });
test("screened text reuses ordered literal substring matching and original preview/reply", () => {
  expect(matchScreenedWordText(["甲乙丙", "甲乙"], settings, "前甲乙丙后"))
    .toEqual({ action: "mute-recall", seconds: 32, screenedReply: "fixture response", preview: "甲乙*" });
  expect(matchScreenedWordText(["🌸🌺🌻"], settings, "🌸🌺🌻" )?.preview).toBe("🌸🌺*");
  expect(matchScreenedWordText(["a.*b"], settings, "axxb")).toBeUndefined();
  expect(matchScreenedWordText(["a.*b"], settings, "a.*b")?.preview).toBe("a.**");
});
test("screened matching preserves disabled, management-command and length exclusions", () => {
  expect(matchScreenedWordText(["屏蔽"], settings, "#解除屏蔽本群屏蔽")).toBeUndefined();
  expect(matchScreenedWordText(["屏蔽"], settings, "#屏蔽词列表")).toBeUndefined();
  expect(matchScreenedWordText(["word"], { ...settings, enable: false }, "word")).toBeUndefined();
  expect(matchScreenedWordText(["word"], settings, "word".repeat(1025))).toBeUndefined();
  expect(matchScreenedWordText(["", "word"], settings, "word")?.preview).toBe("wo**");
});

test("legacy stored screened policy preserves local-before-global precedence through the shared matcher", async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os"), { join } = await import("node:path"), { pathToFileURL } = await import("node:url");
  const { createGroupScreenedWords } = await import("../screened-words.ts");
  const directory = await mkdtemp(join(tmpdir(), "lotus-group-pure-screened-"));
  try {
    await mkdir(join(directory, "config"), { recursive: true });
    await mkdir(join(directory, "data/group/screened-words"), { recursive: true });
    await writeFile(join(directory, "config/group-screened-words.yaml"), Bun.YAML.stringify(settings));
    await writeFile(join(directory, "data/group/screened-words/123.yaml"), Bun.YAML.stringify(["甲乙"]));
    await writeFile(join(directory, "data/group/screened-words/global.yaml"), Bun.YAML.stringify(["甲乙丙"]));
    const signal = new AbortController().signal;
    const stored = createGroupScreenedWords(pathToFileURL(directory + "/"), async () => ({ close() {} }), signal);
    expect(await stored.match(123, "甲乙丙", signal)).toEqual(matchScreenedWordText(["甲乙", "甲乙丙"], settings, "甲乙丙"));
    expect((await stored.match(123, "甲乙丙", signal))?.preview).toBe("甲乙");
  } finally { await rm(directory, { recursive: true, force: true }); }
});
