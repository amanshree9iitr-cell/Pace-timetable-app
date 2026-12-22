// PACE omr-read v1: AI reads an OMR answer sheet the app cannot read itself
// (another printed OMR design, a skewed / faint / upside-down scan). Admin or teachers only.
// Returns { roll, name, answers:[{q,a}] }. Uses GEMINI_API_KEY (or GEMINI_FREE_KEY), Claude key as backup.
import { createClient } from "npm:@supabase/supabase-js@2";

const ADMIN = "iitianspacetimetable@gmail.com";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

function prompt(n: number, nums: string[]) {
  return `This is a scanned, filled-in OMR answer sheet from an Indian coaching institute (NEET/JEE style). It may be any printed OMR design, and it may be rotated.
Read it very carefully:
1. "roll": the roll number. Read the darkened bubbles of the roll-number grid column by column; if there is no bubble grid, read the handwritten roll number. Digits only. "" if you cannot read it.
2. "name": the student's name as written on the sheet ("" if none).
3. "answers": for EVERY question number from 1 to ${n}, the option the student darkened: "A", "B", "C" or "D" (if the options are printed 1,2,3,4 then 1=A, 2=B, 3=C, 4=D).
   - "" if no bubble is darkened for that question.
   - "*" if two or more bubbles are darkened for it.
   ${nums.length ? `- Questions ${nums.join(", ")} are numerical: give the number written or bubbled (e.g. "12" or "3.5").` : ""}
   Only count a bubble as darkened when it is clearly filled in. Keep question numbers exactly as printed; never shift rows or columns.
Return all ${n} questions in "answers". Reply with JSON only: {"roll":"","name":"","answers":[{"q":1,"a":"B"}, ...]}`;
}
const schema = { type: "OBJECT", properties: { roll: { type: "STRING" }, name: { type: "STRING" },
  answers: { type: "ARRAY", items: { type: "OBJECT", properties: { q: { type: "INTEGER" }, a: { type: "STRING" } }, required: ["q", "a"] } } }, required: ["roll", "name", "answers"] };

async function gemini(text: string, img: string): Promise<any> {
  const keys = [Deno.env.get("GEMINI_API_KEY"), Deno.env.get("GEMINI_API_KEY_ANSWER"), Deno.env.get("GEMINI_FREE_KEY")].map((k) => (k || "").trim()).filter((k, i, a) => k && a.indexOf(k) === i);
  const models = [...new Set([Deno.env.get("GEMINI_MODEL") || "gemini-3-flash", "gemini-flash-latest", "gemini-3-flash-preview", "gemini-3.1-flash-lite"])];
  let last = "no Gemini key in Secrets";
  for (const key of keys) for (const model of models) {
    for (const plain of [false, true]) {
      const gc: any = { responseMimeType: "application/json", responseSchema: schema };
      if (!plain) gc.thinkingConfig = { thinkingLevel: "low" };
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ contents: [{ parts: [{ text }, { inline_data: { mime_type: "image/jpeg", data: img } }] }], generationConfig: gc }) });
      let b: any = {}; try { b = await r.json(); } catch { /* */ }
      if (r.ok) { const t = (b?.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join(""); try { return JSON.parse(t); } catch { last = "Gemini gave unreadable output"; break; } }
      last = `Gemini ${model}: ${String(b?.error?.message || r.status).slice(0, 160)}`;
      if (r.status === 400 && /thinking/i.test(last) && !plain) continue;
      break;
    }
    if (/api key|billing|prepay|credit/i.test(last)) break;
  }
  throw new Error(last);
}
async function claude(text: string, img: string): Promise<any> {
  const key = ["ANTHROPIC_API_KEY", "CLAUDE_CHECK_KEY", "CLAUDE_API_KEY"].map((k) => Deno.env.get(k) || "").find((v) => v.trim());
  if (!key) throw new Error("no Claude key");
  const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({ model: Deno.env.get("CLAUDE_MODEL") || "claude-sonnet-5-5", max_tokens: 8000,
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: img } }, { type: "text", text }] }] }) });
  const b: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Claude: " + String(b?.error?.message || r.status).slice(0, 160));
  const t = (b.content || []).map((c: any) => c.text || "").join(""), m = t.match(/\{[\s\S]*\}/);
  return JSON.parse(m ? m[0] : t);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("PACE_SECRET_KEY")!);
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = await sb.auth.getUser(jwt);
    if (!user) return json({ error: "Please sign in again." }, 401);
    const isAdmin = (user.email || "").toLowerCase() === ADMIN;
    if (!isAdmin) { const { data: me } = await sb.from("pace_teacher_accounts").select("teacher_id").eq("user_id", user.id); if (!(me || []).length) return json({ error: "Only the admin or teachers can read OMR sheets." }, 403); }
    const body = await req.json();
    const n = Math.max(1, Math.min(250, Math.round(+body.n || 180)));
    const nums: string[] = (Array.isArray(body.nums) ? body.nums : []).map((x: unknown) => String(x)).slice(0, 100);
    const img = String(body.image || "");
    if (!img || img.length > 6_000_000) return json({ error: "No sheet image (or it is too large)." }, 400);
    const text = prompt(n, nums);
    let out: any, how = "gemini";
    try { out = await gemini(text, img); } catch (e) { const ge = String((e as Error).message); try { out = await claude(text, img); how = "claude"; } catch (e2) { return json({ error: ge + " · " + String((e2 as Error).message) }, 502); } }
    try { await sb.from("pace_ai_usage").insert({ fn: "omr-read", action: "omr read", model: how, in_tok: 0, out_tok: 0, think_tok: 0 }); } catch { /* meter optional */ }
    const answers = (out?.answers || []).filter((x: any) => +x.q >= 1 && +x.q <= n).map((x: any) => ({ q: +x.q, a: String(x.a ?? "").trim().slice(0, 12) }));
    return json({ ok: true, roll: String(out?.roll || "").replace(/\D/g, "").slice(0, 20), name: String(out?.name || "").trim().slice(0, 120), answers });
  } catch (e) {
    return json({ error: String((e as Error)?.message || e).slice(0, 300) }, 500);
  }
});
