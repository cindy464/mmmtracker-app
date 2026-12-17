import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.9.16";

// Sends MMM ping emails from a free Gmail account (no domain or super admin needed).
// Secrets (Supabase > Edge Functions > Secrets), never in this file:
//   GMAIL_USER          the alerts Gmail address
//   GMAIL_APP_PASSWORD  its 16-letter app password
// Supabase blocks ports 25 and 587, so we use Gmail's SSL port 465.
// Order: Brevo (BREVO_API_KEY + BREVO_SENDER), then Gmail, then Resend (RESEND_API_KEY).
const APP_URL = "https://mmmtracker-app.vercel.app";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });

function escapeHtml(s: string) {
  return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

// The "flash card" email: a bold solid-colour card with a button back to the app.
function renderFlashCardHtml(opts: { heading: string; body: string; footer: string; accentColor: string }) {
  const { heading, body, footer, accentColor } = opts;
  return `<!doctype html>
<html><body style="margin:0;padding:32px 16px;background:#F7F1EE;font-family:'Segoe UI',Arial,sans-serif;">
  <table role="presentation" width="100%" style="max-width:420px;margin:0 auto;"><tr><td>
    <div style="background:${accentColor};border-radius:24px;padding:32px 28px;border:3px solid #433D7B;box-shadow:6px 6px 0 #433D7B;">
      <div style="color:#ffffff;font-size:12px;font-weight:800;letter-spacing:2px;text-transform:uppercase;opacity:0.85;margin-bottom:12px;">ChezaCheza MMM</div>
      <div style="color:#ffffff;font-size:26px;font-weight:800;line-height:1.15;margin-bottom:16px;">${escapeHtml(heading)}</div>
      <div style="background:rgba(255,255,255,0.15);border-radius:14px;padding:18px;color:#ffffff;font-size:14px;line-height:1.5;white-space:pre-wrap;">${escapeHtml(body)}</div>
      <div style="margin-top:20px;"><a href="${APP_URL}" style="display:inline-block;background:#ffffff;color:#433D7B;text-decoration:none;font-weight:800;font-size:13px;padding:12px 22px;border-radius:12px;border:2px solid #433D7B;">Open MMM Workspace</a></div>
      <div style="color:rgba(255,255,255,0.8);font-size:11px;margin-top:16px;">${escapeHtml(footer)}</div>
    </div>
  </td></tr></table>
</body></html>`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS_HEADERS });

  try {
    // Only signed-in staff can send, and only to staff addresses.
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: userData } = await admin.auth.getUser(jwt);
    const caller = userData?.user?.email?.toLowerCase() || "";
    if (!caller.endsWith("@chezachezadance.org")) return reply({ error: "Sign in with your ChezaCheza email" }, 401);

    const { to, heading, body, footer, accentColor, subject } = await req.json();
    if (!to || !heading || !body) return reply({ error: "Missing to, heading, or body" }, 400);
    const recipient = String(to).trim().toLowerCase();
    if (!/^[^\s@]+@chezachezadance\.org$/.test(recipient)) return reply({ error: "Pings go to @chezachezadance.org addresses only" }, 400);

    const html = renderFlashCardHtml({ heading, body, footer: footer || "", accentColor: accentColor || "#C31C6C" });
    const subj = subject || heading;
    const text = `${heading}\n\n${body}\n\n${footer || ""}\n\nOpen MMM: ${APP_URL}`;

    // Brevo (free, 300/day): needs BREVO_API_KEY and BREVO_SENDER (a sender address verified in Brevo).
    const brevoKey = Deno.env.get("BREVO_API_KEY");
    const brevoSender = Deno.env.get("BREVO_SENDER");
    if (brevoKey && brevoSender) {
      const r = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": brevoKey, "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ sender: { name: "ChezaCheza MMM", email: brevoSender }, to: [{ email: recipient }], replyTo: { email: caller }, subject: subj, htmlContent: html, textContent: text }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { console.error("brevo failed", r.status, JSON.stringify(d)); return reply({ error: d?.message || "Brevo error" }, r.status); }
      return reply({ success: true, id: d?.messageId, via: "brevo" });
    }

    const gmailUser = Deno.env.get("GMAIL_USER");
    const gmailPass = Deno.env.get("GMAIL_APP_PASSWORD");
    if (gmailUser && gmailPass) {
      const transport = nodemailer.createTransport({
        host: "smtp.gmail.com", port: 465, secure: true,
        auth: { user: gmailUser, pass: gmailPass.replace(/\s+/g, "") },
      });
      const info = await transport.sendMail({
        from: `"ChezaCheza MMM" <${gmailUser}>`,
        replyTo: caller,
        to: recipient, subject: subj, html, text,
      });
      return reply({ success: true, id: info.messageId, via: "gmail" });
    }

    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (!resendKey) return reply({ error: "Email is not set up yet" }, 503);
    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: "ChezaCheza MMM <onboarding@resend.dev>", to: [recipient], subject: subj, html }),
    });
    const resendData = await resendRes.json();
    if (!resendRes.ok) return reply({ error: resendData?.message || "Resend API error" }, resendRes.status);
    return reply({ success: true, id: resendData?.id, via: "resend" });
  } catch (err) {
    // Log what went wrong (never the password) so problems can be traced in Supabase logs.
    const e = err as { code?: string; responseCode?: number; response?: string; command?: string; message?: string };
    console.error("send-flash-card-email failed", JSON.stringify({ code: e?.code, responseCode: e?.responseCode, command: e?.command, response: e?.response, message: e?.message }));
    return reply({ error: String(err) }, 500);
  }
});
