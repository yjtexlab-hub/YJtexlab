import "server-only";

import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { google } from "googleapis";
import { after } from "next/server";
import { rpc, supabaseEnabled } from "./crm/client";

type Source = "website/contact" | "website/swatches";
type Row = { source: Source; company: string; subject: string };
type Binding = { channel: string; team: string; owner: string; botUser: string; botId: string };
type Config = { sheet: string; tab: string; afterRow: number; botToken: string; hookToken: string; binding: Binding };
type Status = "done" | "existing" | "held" | "retry_needed" | "ignored";

const LABELS = { "website/contact": "웹사이트 협업 문의", "website/swatches": "스와치 롤 구매 문의" } as const;
const TEXT_LIMIT = [120, 160] as const;
const positive = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 2 && Number(value) <= 10000000;
const sourceOf = (value: unknown): Source | null => value === "website/contact" || value === "website/swatches" ? value : null;

function slackBinding(raw: string | undefined): Binding | null {
  if (!raw || raw.length > 512) return null;
  try {
    const value = JSON.parse(raw);
    const shape = (v: unknown, r: RegExp) => typeof v === "string" && r.test(v);
    if (!value || !shape(value.channel, /^[CG][A-Z0-9]{8,20}$/) ||
        !shape(value.team, /^T[A-Z0-9]{8,20}$/) || !shape(value.owner, /^[UW][A-Z0-9]{8,20}$/) ||
        !shape(value.botUser, /^[UW][A-Z0-9]{8,20}$/) || !shape(value.botId, /^B[A-Z0-9]{8,20}$/) ||
        value.owner === value.botUser) return null;
    const { channel, team, owner, botUser, botId } = value;
    return { channel, team, owner, botUser, botId };
  } catch { return null; }
}

function config(): Config | null {
  // Route and producer remain inert in Preview and until ONE authoritative
  // producer/worker is explicitly paired with its fallback, no dual publishers.
  if (process.env.VERCEL_ENV !== "production" || !supabaseEnabled() ||
      process.env.YJ_WEB_INQUIRY_SLACK_MODE !== "shared-ledger-v1") return null;
  const sheet = process.env.GOOGLE_CONTACT_SPREADSHEET_ID;
  const tab = process.env.GOOGLE_CONTACT_SHEET_NAME || "Inquiries";
  const afterRow = Number(process.env.YJ_WEB_INQUIRY_SLACK_AFTER_ROW);
  const botToken = process.env.YJ_WEB_INQUIRY_SLACK_BOT_TOKEN;
  const binding = slackBinding(process.env.YJ_WEB_INQUIRY_SLACK_BINDING);
  const hookToken = process.env.YJ_WEB_INQUIRY_SLACK_HOOK_TOKEN;
  if (!sheet || !/^[A-Za-z0-9_-]{10,128}$/.test(sheet) || sheet !== process.env.YJ_WEB_INQUIRY_SLACK_SHEET_ID ||
      tab !== process.env.YJ_WEB_INQUIRY_SLACK_SHEET_TAB || !/^[A-Za-z0-9가-힣 _.-]{1,100}$/.test(tab) ||
      !/^[1-9][0-9]{0,7}$/.test(process.env.YJ_WEB_INQUIRY_SLACK_AFTER_ROW || "") ||
      !Number.isSafeInteger(afterRow) || afterRow < 1 || afterRow >= 10000000 ||
      !binding || !botToken || !/^xoxb-[A-Za-z0-9-]{20,250}$/.test(botToken) ||
      !hookToken || !/^[A-Za-z0-9_-]{32,128}$/.test(hookToken)) return null;
  return { sheet, tab, afterRow, botToken, hookToken, binding };
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
function safeText(value: unknown, limit: number) {
  if (typeof value !== "string") return "";
  const plain = Array.from(value).map(char => {
    const n = char.charCodeAt(0);
    return n < 32 || (n >= 127 && n <= 159) || (n >= 8203 && n <= 8207) ||
      (n >= 8234 && n <= 8238) || (n >= 8294 && n <= 8297) ? " " : char;
  }).join("").replace(/\s+/g, " ").trim();
  return Array.from(plain).slice(0, limit).join("");
}
function sheetTimeForSlack(value: unknown): string {
  const text = safeText(value, 40);
  const serial = typeof value === "number" ? value : /^[0-9]{5}(?:\.[0-9]+)?$/.test(text) ? Number(text) : NaN;
  // Sheets serial timestamps are local wall time, not UTC instants. Use
  // UTC date arithmetic purely to render their stored KST calendar fields.
  // Limit conversion to the operational date window; preserve formatted text.
  if (!Number.isFinite(serial) || serial < 36526 || serial >= 73051) return text;
  const epoch = Date.UTC(1899, 11, 30);
  const date = new Date(epoch + Math.round(serial * 86400) * 1000);
  return date.toISOString().slice(0, 19).replace("T", " ");
}
class BridgeFailure extends Error {}
function check(value: unknown): asserts value {
  if (!value) throw new BridgeFailure("internal_inquiry_slack");
}

async function readOnlySheets() {
  const credentials = process.env.GOOGLE_SERVICE_ACCOUNT_JSON ||
    (process.env.GOOGLE_SERVICE_ACCOUNT_KEY_PATH ? await readFile(process.env.GOOGLE_SERVICE_ACCOUNT_KEY_PATH, "utf8") : null);
  check(credentials);
  const auth = new google.auth.GoogleAuth({
    credentials: JSON.parse(credentials),
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  return google.sheets({ version: "v4", auth });
}

async function readConfirmedRow(cfg: Config, row: number): Promise<Row | null> {
  const client = await readOnlySheets();
  const out = await client.spreadsheets.values.batchGet({
    spreadsheetId: cfg.sheet,
    // Only read the old fingerprint projection here, before Slack verification.
    ranges: [`'${cfg.tab}'!A${row}:B${row}`, `'${cfg.tab}'!D${row}`, `'${cfg.tab}'!F${row}`],
    valueRenderOption: "FORMATTED_VALUE",
  }, { timeout: 5_000, retry: false });
  const values = out.data.valueRanges;
  const content = values?.[0]?.values?.[0];
  const src = sourceOf(values?.[2]?.values?.[0]?.[0]);
  const company = safeText(content?.[1], TEXT_LIMIT[0]);
  const subject = safeText(values?.[1]?.values?.[0]?.[0], TEXT_LIMIT[1]);
  if (!src || !sheetTimeForSlack(content?.[0]) || !company || !subject) return null;
  return { source: src, company, subject };
}

type Details = { time: string; reply: string; body: string };
async function readAuthorizedDetails(cfg: Config, row: number, expected: Row): Promise<Details> {
  const client = await readOnlySheets();
  const out = await client.spreadsheets.values.get({
    spreadsheetId: cfg.sheet,
    range: `'${cfg.tab}'!A${row}:F${row}`,
    valueRenderOption: "FORMATTED_VALUE",
  }, { timeout: 5_000, retry: false });
  const current = out.data.values?.[0];
  check(current);
  const [time, company, reply, subject, body, source] = current;
  // The detail fetch must still describe the same row and fingerprint.
  check(source === expected.source && safeText(company, TEXT_LIMIT[0]) === expected.company
    && safeText(subject, TEXT_LIMIT[1]) === expected.subject);
  const timeText = sheetTimeForSlack(time);
  check(timeText && typeof body === "string" && body.trim());
  const address = typeof reply === "string" ? reply.trim() : "";
  return {
    time: timeText,
    reply: address.length <= 254 && /^[^\s@<>\x00-\x1f\x7f]+@[^\s@<>\x00-\x1f\x7f]+\.[^\s@<>\x00-\x1f\x7f]+$/.test(address)
      ? address : "회신 주소는 접수 시트에서 확인해 주세요.",
    // Plain text preserves inquiries and line items, never parses customer Slack syntax.
    body: body.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, " "),
  };
}

function bodyBlocks(body: string) {
  // Slack section limit 3,000 characters; use <= 2,700 UTF-16 units per
  // block (including labels), up to three blocks. Avoid splitting surrogates.
  const chunks: string[] = [];
  let offset = 0;
  while (offset < body.length && chunks.length < 3) {
    let end = Math.min(body.length, offset + 2690);
    const next = body.charCodeAt(end);
    if (next >= 0xdc00 && next <= 0xdfff) end -= 1;
    chunks.push(body.slice(offset, end));
    offset = end;
  }
  return {
    truncated: offset < body.length,
    blocks: chunks.map((chunk, index) => ({
      type: "section",
      text: { type: "plain_text", text: index === 0 ? `문의 내용\n${chunk}` : chunk },
    })),
  };
}

async function slack(cfg: Config, method: "auth.test" | "conversations.info" | "conversations.members" | "chat.postMessage",
  body?: object) {
  const query = method.startsWith("conversations.") ? `?channel=${cfg.binding.channel}&limit=25` : "";
  const response = await fetch(`https://slack.com/api/${method}${query}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${cfg.botToken}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(4_000),
  });
  check(response.ok);
  const result = await response.json();
  check(result?.ok === true);
  return result;
}
async function verifySlack(cfg: Config) {
  // Each destination is pinned and revalidated before claiming. Never accept
  // arbitrary destinations, Slack Connect or new memberships by default.
  const [a, i, m] = await Promise.all([slack(cfg, "auth.test"), slack(cfg, "conversations.info"), slack(cfg, "conversations.members")]);
  const c = i.channel;
  check(a.team_id === cfg.binding.team && a.user_id === cfg.binding.botUser && a.bot_id === cfg.binding.botId);
  check(c?.id === cfg.binding.channel && c.is_private === true && c.is_shared === false &&
    c.is_org_shared === false && c.is_ext_shared === false && c.is_archived === false);
  check(Array.isArray(m.members) && m.members.length === 2 && m.members.includes(cfg.binding.owner) &&
    m.members.includes(cfg.binding.botUser) && !m.response_metadata?.next_cursor);
}
type Receipt = { state: "queued" | "claimed" | "sent" | "sending" | "uncertain" | "missing" | "conflict" };

async function deliver(cfg: Config, row: number, data: Row): Promise<Status> {
  // One physical append-only sheet row is the authoritative identity for both
  // after-save and signed fallback. The fingerprint catches reuse/conflicting rows.
  const key = digest(JSON.stringify([cfg.sheet, cfg.tab, row]));
  const fp = digest(JSON.stringify([data.source, data.company, data.subject]));
  const base = { p_key: key, p_fingerprint: fp };
  const enqueued = await rpc<Receipt>("yj_web_inquiry_slack_enqueue", { ...base, p_row: row, p_source: data.source });
  if (enqueued.state === "sent") return "existing";
  if (enqueued.state !== "queued") return "held";
  await verifySlack(cfg);
  const details = await readAuthorizedDetails(cfg, row, data);
  const body = bodyBlocks(details.body);
  const claim = randomUUID();
  const receipt = await rpc<Receipt>("yj_web_inquiry_slack_claim", { ...base, p_claim: claim });
  if (receipt.state !== "claimed") return receipt.state === "sent" ? "existing" : "held";
  // A process exit after claim is inherently ambiguous. Never re-lease for
  // blind resend; use Slack history readback and manual operator reconciliation.
  try {
    const title = LABELS[data.source];
    const sheetLink = `https://docs.google.com/spreadsheets/d/${cfg.sheet}/edit#gid=0&range=A${row}:F${row}`;
    const result = await slack(cfg, "chat.postMessage", {
      channel: cfg.binding.channel, client_msg_id: claim, text: title, parse: "none", unfurl_links: false, unfurl_media: false,
      blocks: [
        { type: "section", text: { type: "plain_text", text: `${title}\n접수 시각 (KST): ${details.time}\n업체 / 이름: ${data.company}\n회신 이메일: ${details.reply}\n제목: ${data.subject}\n접수 행: ${row}` } },
        ...body.blocks,
        ...(body.truncated ? [{ type: "section", text: { type: "plain_text", text: "본문이 길어 일부만 표시합니다. 전체 내용은 ‘원문 더 보기’에서 확인하세요." } }] : []),
        { type: "actions", elements: [{ type: "button", text: { type: "plain_text", text: body.truncated ? "원문 더 보기" : "접수 행 보기" }, url: sheetLink }] },
      ],
    });
    check(result.channel === cfg.binding.channel && result.message?.bot_id === cfg.binding.botId &&
      typeof result.ts === "string" && /^\d{8,14}\.\d{6}$/.test(result.ts));
    const done = await rpc<Receipt>("yj_web_inquiry_slack_finish", { ...base, p_claim: claim, p_slack_ts: result.ts });
    return done.state === "sent" ? "done" : "held";
  } catch {
    // If response (or committing its receipt) is uncertain, preserve quarantine.
    // Sending is already persisted, even if this best-effort transition fails.
    await rpc<Receipt>("yj_web_inquiry_slack_finish", { ...base, p_claim: claim, p_slack_ts: null }).catch(() => undefined);
    return "held";
  }
}

async function run(cfg: Config, row: number, expected?: Source): Promise<Status> {
  if (!positive(row) || row <= cfg.afterRow) return "ignored";
  try {
    const confirmed = await readConfirmedRow(cfg, row);
    if (!confirmed) return "retry_needed";
    if (expected && expected !== confirmed.source) return "held";
    return await deliver(cfg, row, confirmed);
  } catch {
    console.warn("web_inquiry_slack_retry_needed");
    return "retry_needed";
  }
}
export function scheduleConfirmedWebInquirySlack(row: number | null, source: Source) {
  const cfg = config();
  if (!cfg || row === null || !positive(row) || row <= cfg.afterRow) return;
  try {
    // The customer response remains byte-for-byte unchanged by notification.
    // Bounded post-response work is backed by the saved Sheet fallback.
    after(async () => {
      const result = await run(cfg, row, source);
      if (result === "held") console.warn("web_inquiry_slack_receipt_held");
    });
  } catch { console.warn("web_inquiry_slack_schedule_failed"); }
}

export async function reconcileWebInquirySlack(request: Request): Promise<{ code: number; status: Status | "unauthorized" | "invalid" }> {
  const cfg = config();
  if (!cfg) return { code: 404, status: "ignored" };
  const supplied = request.headers.get("authorization") ?? "";
  if (supplied.length > 140 ||
      !timingSafeEqual(Buffer.from(digest(supplied)), Buffer.from(digest(`Bearer ${cfg.hookToken}`)))) {
    return { code: 401, status: "unauthorized" };
  }
  const reader = request.body?.getReader();
  if (!reader) return { code: 400, status: "invalid" };
  try {
    let count = 0;
    const parts: Uint8Array[] = [];
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      count += chunk.value.length;
      if (count > 256) {
        await reader.cancel().catch(() => undefined);
        return { code: 400, status: "invalid" };
      }
      parts.push(chunk.value);
    }
    const value = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (!value || Object.keys(value).length !== 1 || !positive(value.row)) return { code: 400, status: "invalid" };
    const status = await run(cfg, value.row);
    return { code: status === "retry_needed" ? 503 : status === "held" ? 409 : 200, status };
  } catch {
    return { code: 400, status: "invalid" };
  } finally { reader.releaseLock(); }
}
