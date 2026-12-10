import { createTranslator as createTextTranslator } from "../../packages/i18n/index.ts";
import messageCatalog from "./i18n/zh-CN.json";
const $t = createTextTranslator("group", messageCatalog.messages);
import { createHash } from "node:crypto";

type Text = { readonly type: "text"; readonly text: string };
type Face = { readonly type: "face"; readonly id: string | number; readonly is_large?: boolean };
type Image = { readonly type: "image"; readonly file: Uint8Array; readonly sub_type?: number };
type ReplyPart = Text | Face | Image;
type Signature = ["text", string] | ["face", string, boolean] | ["image", ...string[]];
type ImageSource = {
  readonly type: "image";
  readonly url?: string;
  readonly resolve?: () => Promise<unknown>;
  readonly sub_type?: number;
};

export interface AutoRepeatEvent {
  readonly self_id?: number;
  readonly group_id?: number;
  readonly user_id?: number;
  readonly sender?: Readonly<Record<string, unknown>>;
  readonly message: unknown;
  readonly adapter?: "milky";
  readonly isDelegated?: boolean;
  readonly reply: (content: readonly ReplyPart[]) => boolean | Promise<boolean>;
}

export type ObserveAutoRepeat = (group: number, run: (receivedAt?: number) => Promise<void>) => void | Promise<void>;

export interface AutoRepeatOptions {
  readonly signal?: AbortSignal;
  readonly isBot?: (userId: number) => boolean;
  readonly readImage?: (url: unknown, signal?: AbortSignal) => Promise<Uint8Array | undefined>;
  readonly now?: () => number;
  readonly observeAutoRepeat?: ObserveAutoRepeat;
}

interface Round {
  readonly hash: string;
  readonly first: string;
  last: number;
  repeated: boolean;
}

const windowMs = 120_000;
const maxGroups = 2_000;

export interface TextRepeatTrackerOptions {
  readonly now?: () => number;
  readonly timeoutMs?: number;
  readonly maxScopes?: number;
}

function createRepeatRounds({ now = () => performance.now(), timeoutMs = windowMs, maxScopes = maxGroups }: TextRepeatTrackerOptions = {}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || !Number.isSafeInteger(maxScopes) || maxScopes < 1) {
    throw new TypeError("auto-repeat-tracker-options-invalid");
  }
  const rounds = new Map<string, Round>();
  return {
    clear(scope: string) { rounds.delete(scope); },
    observe(scope: string, actor: string, hash: string | undefined, receivedAt?: number): boolean {
      if (!hash) { rounds.delete(scope); return false; }
      const timestamp = receivedAt ?? now();
      const prior = rounds.get(scope);
      const round = prior?.hash === hash && timestamp - prior.last <= timeoutMs
        ? prior : { hash, first: actor, repeated: false, last: timestamp };
      round.last = timestamp;
      rounds.delete(scope);
      rounds.set(scope, round);
      if (rounds.size > maxScopes) rounds.delete(rounds.keys().next().value!);
      if (round.repeated || round.first === actor) return false;
      round.repeated = true;
      return true;
    },
  };
}

/** Text-only repetition state, independent of transport, identities and delivery. */
export function createTextRepeatTracker(options: TextRepeatTrackerOptions = {}) {
  const rounds = createRepeatRounds(options);
  return {
    clear: rounds.clear,
    observe({ scope, actor, text, bot = false, command = false }: {
      readonly scope: string; readonly actor: string; readonly text: string;
      readonly bot?: boolean; readonly command?: boolean;
    }): boolean {
      if (typeof scope !== "string" || !scope || typeof actor !== "string" || !actor || bot) return false;
      const message = !command && typeof text === "string" ? prepare([{ type: "text", text }], undefined, false) : undefined;
      return rounds.observe(scope, actor, message?.hash);
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function positiveId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function oneBotImageSubType(value: unknown): number | undefined {
  const code = typeof value === "string" && /^[0-7]$/u.test(value) ? Number(value) : value;
  if (typeof code === "number" && Number.isInteger(code) && code >= 0 && code <= 7) return code;
}

function imageSource(data: Record<string, unknown>, adapter?: "milky") {
  const file = typeof data.file === "string" ? data.file : undefined;
  const url = typeof data.url === "string" && data.url ? data.url
    : adapter !== "milky" && file && /^https:\/\//iu.test(file) ? file : undefined;
  if (adapter === "milky") {
    const resource = data.resource_id;
    const resolve = typeof data.getDownloadUrl === "function" ? data.getDownloadUrl as ImageSource["resolve"] : undefined;
    if (typeof resource === "string" && resource && resource.length <= 4_096 && !/\s/u.test(resource) && (url || resolve)) {
      return { identity: ["milky", resource], url, resolve };
    }
  } else if (url && file) {
    const md5 = /(?:^|[/\\])([a-f\d]{32})(?:\.[a-z\d]+)?$/iu.exec(file)?.[1];
    if (md5) return { identity: ["md5", md5.toLowerCase()], url, resolve: undefined };
  }
  if (url) return { identity: ["url", url], url, resolve: undefined };
}

function prepare(message: unknown, adapter: AutoRepeatEvent["adapter"], withImages: boolean) {
  if (!Array.isArray(message)) return;
  const signature: Signature[] = [];
  const payload: (Text | Face | ImageSource)[] = [];
  let text = "";
  for (const part of message) {
    if (!isRecord(part)) return;
    const data = isRecord(part.data) ? part.data : part;
    switch (part.type) {
      case "text": {
        if (typeof data.text !== "string") return;
        const value = data.text.replaceAll("\r\n", "\n");
        text += value;
        const previous = signature.at(-1);
        if (previous?.[0] === "text") previous[1] += value;
        else signature.push(["text", value]);
        payload.push({ type: "text", text: value });
        break;
      }
      case "face": {
        const id = data.id;
        if (typeof id !== "number" && typeof id !== "string") return;
        if (typeof id === "number" ? !Number.isSafeInteger(id) || id < 0 : !/^\d+$/u.test(id)) return;
        const is_large = data.is_large === true;
        signature.push(["face", String(id), is_large]);
        payload.push({ type: "face", id, ...(is_large && { is_large }) });
        break;
      }
      case "image": {
        const image = withImages && imageSource(data, adapter);
        if (!image) return;
        signature.push(["image", ...image.identity]);
        const sub_type = adapter === "milky" ? undefined : oneBotImageSubType(data.sub_type);
        payload.push({ type: "image", url: image.url, resolve: image.resolve, sub_type });
        break;
      }
      default: return;
    }
  }
  if (!signature.length || /^[#＃/*＊%％]/u.test(text.trimStart())) return;
  if (!text.trim() && signature.every(([type]) => type === "text")) return;
  return { hash: createHash("sha256").update(JSON.stringify(signature)).digest("hex"), payload };
}

export function createAutoRepeat({
  signal, isBot, readImage, observeAutoRepeat, now = () => performance.now(),
}: AutoRepeatOptions = {}) {
  const rounds = createRepeatRounds({ now });

  return async (event: AutoRepeatEvent, session?: AbortSignal): Promise<void> => {
    const { group_id, user_id } = event;
    if (!session || session.aborted || signal?.aborted || event.isDelegated || !positiveId(group_id) || !positiveId(user_id) || event.self_id === user_id ||
        event.sender?.is_bot === true || isBot?.(user_id)) return;
    const group = group_id, user = user_id;

    const message = prepare(event.message, event.adapter, !!readImage);
    const active = signal ? AbortSignal.any([signal, session]) : session;
    const reply = event.reply.bind(event);
    async function observe(receivedAt?: number) {
      if (active.aborted) return;
      if (!rounds.observe(String(group), String(user), message?.hash, receivedAt) || !message) return;

      async function read(url: unknown) {
        if (active.aborted || typeof url !== "string") return;
        try { return await readImage?.(url, active); }
        catch { return; }
      }
      const result: ReplyPart[] = [];
      for (const part of message.payload) {
        if (active.aborted) return;
        if (part.type !== "image") {
          result.push(part);
          continue;
        }
        let file = await read(part.url);
        if (!file?.byteLength && !active.aborted && part.resolve) {
          const renewed = await Promise.resolve().then(part.resolve).catch(() => undefined);
          if (renewed !== part.url) file = await read(renewed);
        }
        if (!file?.byteLength) return;
        result.push({ type: "image", file, ...(part.sub_type !== undefined && { sub_type: part.sub_type }) });
      }
      if (active.aborted) return;
      try {
        if (!await reply(result)) console.warn($t("auto-repeat.text_38641df4d7"));
      } catch {
        console.warn($t("auto-repeat.text_bfb21df83c"));
      }
    }
    if (observeAutoRepeat) await observeAutoRepeat(group, observe);
    else await observe();
  };
}
