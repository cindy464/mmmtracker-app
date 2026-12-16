import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// The Gemini key lives in Supabase > Edge Functions > Secrets as GEMINI_API_KEY,
// never in this file (this repository is public).
// Only signed-in @chezachezadance.org staff can use it, and only for the fixed
// categories below, so nobody else can run up the Gemini quota.
// Tried in this order. Google's free tier is often busy ("high demand"), so when
// one model is busy or slow we move to the next instead of waiting on it.
const MODELS = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest", "gemini-flash-latest"];

const ALLOWED_CATEGORIES = new Set([
  "wellness", "management", "nutrition", "weekly", "monthly",
  "donor", "agenda", "atrisk", "recognition", "followup", "chat",
]);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-health-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });

// Each try gives up after 30 seconds, and we stop trying after about 2 minutes,
// before Supabase's 150-second limit, so people always get a clear message.
async function callGemini(key: string, prompt: string): Promise<{ ok: boolean; status: number; data: any; model?: string }> {
  let lastStatus = 503;
  let lastData: any = null;
  const started = Date.now();
  const order = [...MODELS, ...MODELS];
  for (let i = 0; i < order.length; i++) {
    const model = order[i];
    if (Date.now() - started > 85_000) break;
    let res: Response;
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        signal: AbortSignal.timeout(30_000),
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          // 2048 so longer outputs (monthly reports) don't get cut off.
          generationConfig: { maxOutputTokens: 2048, temperature: 0.7 },
        }),
      });
    } catch (e) {
      console.error("ai-assistant:", model, "no answer after", Date.now() - started, "ms:", String(e));
      lastStatus = 504;
      continue;
    }
    const data = await res.json().catch(() => ({}));
    console.log("ai-assistant:", model, "status", res.status, "after", Date.now() - started, "ms");
    if (res.ok) return { ok: true, status: res.status, data, model };
    lastStatus = res.status; lastData = data;
    // Busy, slow or retired model: try the next one. Anything else (bad key, bad request): stop.
    if (![429, 500, 503, 504, 404].includes(res.status)) break;
    if (res.status !== 404) await new Promise(r => setTimeout(r, 800));
  }
  return { ok: false, status: lastStatus, data: lastData };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });

  try {
    // Only signed-in staff. (The public app key alone is not enough.)
    // The health check can also run a tiny test with its own key.
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const healthKey = req.headers.get("x-health-key");
    let isHealth = false;
    if (healthKey) {
      const { data: row } = await admin.from("app_secrets").select("value").eq("name", "HEALTH_CRON_KEY").maybeSingle();
      isHealth = !!row?.value && row.value === healthKey;
    }
    if (!isHealth) {
      const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: userData } = await admin.auth.getUser(jwt);
      const caller = userData?.user?.email?.toLowerCase() || "";
      if (!caller.endsWith("@chezachezadance.org")) return reply({ error: "Sign in with your ChezaCheza email" }, 401);
    }

    console.log("ai-assistant: signed in ok", isHealth ? "(health test)" : "");
    const key = Deno.env.get("GEMINI_API_KEY");
    if (!key) return reply({ error: "The AI helper is not set up yet" });

    const body = await req.json();
    // Health test: check the key and Gemini quickly, never showing the key itself.
    if (isHealth && body?.action === "diag") {
      const r = await callGemini(key, typeof body.prompt === "string" ? body.prompt.slice(0, 20000) : "Reply with the single word OK.");
      const text = r.data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "";
      const out = { ok: r.ok, status: r.status, model: r.model || null, error: r.data?.error?.message?.slice(0, 160) || null, text: body.prompt ? text : undefined };
      return reply(out);
    }
    const { category, prompt } = body;
    console.log("ai-assistant: request", category, typeof prompt === "string" ? prompt.length : -1, "chars");
    // Problems are sent as a normal answer (200) so the app shows a clear line, not "non-2xx".
    if (!category || !ALLOWED_CATEGORIES.has(category)) return reply({ error: "This AI option isn't available. Please refresh the app and try again." });
    // A month of real updates can be long, so allow up to about 120,000 characters (well within Gemini's limit).
    if (!prompt || typeof prompt !== "string") return reply({ error: "Nothing to send to the AI. Please try again." });
    if (prompt.length > 120000) return reply({ error: "This is too much text for the AI at once. Pick one department and try again." });

    const { ok, status, data } = await callGemini(key, prompt);
    if (!ok) {
      const busy = [429, 500, 503, 504].includes(status);
      const friendly = busy
        ? "Google's free AI is very busy right now. Please try Generate again in a minute or two."
        : "The AI helper couldn't answer (" + (data?.error?.message || "Gemini error " + status) + ").";
      console.error("ai-assistant: Gemini gave up", status, data?.error?.status || "");
      // Sent as a normal answer so the app shows this message instead of a technical one.
      return reply({ error: friendly });
    }

    const finishReason = data?.candidates?.[0]?.finishReason;
    const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "";
    return reply({ text, truncated: finishReason === "MAX_TOKENS" });
  } catch (err) {
    console.error("ai-assistant failed", String(err));
    return reply({ error: "Something went wrong. Please try again." });
  }
});
