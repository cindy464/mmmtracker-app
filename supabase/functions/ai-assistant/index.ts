import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// The Gemini key lives in Supabase > Edge Functions > Secrets as GEMINI_API_KEY,
// never in this file (this repository is public).
// Only signed-in @chezachezadance.org staff can use it, and only for the fixed
// categories below, so nobody else can run up the Gemini quota.
const MODEL = "gemini-flash-latest";

const ALLOWED_CATEGORIES = new Set([
  "wellness", "management", "nutrition", "weekly", "monthly",
  "donor", "agenda", "atrisk", "recognition", "followup",
]);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });

// Gemini's free tier occasionally returns 503 "model overloaded" during
// traffic spikes. Retrying here means the person clicking "Generate" doesn't
// have to click it twice.
async function callGeminiWithRetry(key: string, prompt: string, attempts = 4): Promise<{ ok: boolean; status: number; data: any }> {
  let lastStatus = 500;
  let lastData: any = null;
  for (let i = 0; i < attempts; i++) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        // 2048 so longer outputs (monthly reports, agendas) don't get cut off.
        generationConfig: { maxOutputTokens: 2048, temperature: 0.7 },
      }),
    });
    const data = await res.json();
    if (res.ok) return { ok: true, status: res.status, data };
    lastStatus = res.status; lastData = data;
    if (res.status !== 503 || i === attempts - 1) break;
    await new Promise(r => setTimeout(r, 700 * (i + 1)));
  }
  return { ok: false, status: lastStatus, data: lastData };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });

  try {
    // Only signed-in staff. (The public app key alone is not enough.)
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: userData } = await admin.auth.getUser(jwt);
    const caller = userData?.user?.email?.toLowerCase() || "";
    if (!caller.endsWith("@chezachezadance.org")) return reply({ error: "Sign in with your ChezaCheza email" }, 401);

    const key = Deno.env.get("GEMINI_API_KEY");
    if (!key) return reply({ error: "The AI helper is not set up yet" }, 503);

    const { category, prompt } = await req.json();
    if (!category || !ALLOWED_CATEGORIES.has(category)) return reply({ error: "Unknown or missing category" }, 400);
    if (!prompt || typeof prompt !== "string" || prompt.length > 20000) return reply({ error: "Missing or oversized prompt" }, 400);

    const { ok, status, data } = await callGeminiWithRetry(key, prompt);
    if (!ok) {
      const friendly = status === 503 ? "Gemini's free tier is busy right now. Please try Generate again in a moment." : (data?.error?.message || "Gemini API error");
      console.error("ai-assistant: Gemini error", status, data?.error?.status || "");
      return reply({ error: friendly }, status);
    }

    const finishReason = data?.candidates?.[0]?.finishReason;
    const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("") || "";
    return reply({ text, truncated: finishReason === "MAX_TOKENS" });
  } catch (err) {
    console.error("ai-assistant failed", String(err));
    return reply({ error: "Something went wrong. Please try again." }, 500);
  }
});
