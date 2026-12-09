import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

// Secrets live on the server only (set with `supabase secrets set`).
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")!;
const FROM_EMAIL = Deno.env.get("FROM_EMAIL") || "invoices@resend.dev";
const APP_URL = Deno.env.get("APP_URL") || "https://lovely0326.github.io/airlogic";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  try {
    // 1. Only a signed-in staff member may send invoices.
    const authHeader = req.headers.get("Authorization") || "";
    const jwt = authHeader.replace(/^Bearer\s+/i, "");
    if (!jwt) return json({ error: "Sign in required" }, 401);

    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser(jwt);
    if (userErr || !userData?.user) return json({ error: "Sign in required" }, 401);

    // 2. Read the invoice on the server. The recipient comes from the database,
    //    not from the browser, so the function cannot be used to email anyone.
    const { invoice_id } = await req.json();
    if (!invoice_id) return json({ error: "invoice_id is required" }, 400);

    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: inv, error: invErr } = await admin
      .from("invoices")
      .select("id, number, due_date, view_token, clients(name, email)")
      .eq("id", invoice_id)
      .single();
    if (invErr || !inv) return json({ error: "Invoice not found" }, 404);

    const to_email = inv.clients?.email;
    if (!to_email) return json({ error: "This client has no email address on file." }, 422);
    if (!inv.view_token) return json({ error: "Invoice has no view link yet." }, 422);

    const { data: lines } = await admin.from("invoice_lines").select("amount").eq("invoice_id", invoice_id);
    const total = (lines || []).reduce((s, l) => s + Number(l.amount || 0), 0)
      .toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const invoice_url = `${APP_URL}/invoice-view.html?token=${inv.view_token}`;
    const to_name = inv.clients?.name || to_email;

    const html = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#f4f6f9;font-family:'Segoe UI',system-ui,sans-serif;">
  <div style="max-width:560px;margin:32px auto;background:#fff;border-radius:10px;overflow:hidden;border:1px solid #e2e7ee;">
    <div style="background:#0f1d33;padding:20px 28px;">
      <span style="color:#fff;font-weight:700;font-size:18px;">Air<span style="color:#d9961b;">Logic</span></span>
    </div>
    <div style="padding:28px;">
      <p style="margin:0 0 8px;color:#1b2435;font-size:15px;">Hi <b>${esc(to_name)}</b>,</p>
      <p style="margin:0 0 20px;color:#5f6b7e;">Your invoice from AirLogic Service Co. is ready to view.</p>
      <div style="background:#f9fafb;border:1px solid #e2e7ee;border-radius:8px;padding:16px 20px;margin-bottom:24px;">
        <div style="display:flex;justify-content:space-between;margin-bottom:6px;">
          <span style="color:#5f6b7e;font-size:13px;">Invoice</span>
          <b style="color:#1b2435;">${esc(inv.number)}</b>
        </div>
        <div style="display:flex;justify-content:space-between;margin-bottom:6px;">
          <span style="color:#5f6b7e;font-size:13px;">Amount due</span>
          <b style="color:#1b2435;">₱ ${esc(total)}</b>
        </div>
        <div style="display:flex;justify-content:space-between;">
          <span style="color:#5f6b7e;font-size:13px;">Due date</span>
          <b style="color:#c0392b;">${esc(inv.due_date || "—")}</b>
        </div>
      </div>
      <a href="${invoice_url}"
         style="display:block;text-align:center;background:#0f8a86;color:#fff;text-decoration:none;padding:13px 24px;border-radius:7px;font-weight:600;font-size:15px;">
        View Invoice →
      </a>
      <p style="margin:20px 0 0;color:#8fa3c0;font-size:12px;text-align:center;">
        You can also print or save this invoice as a PDF from the link above.<br>
        Questions? Reply to this email or contact your AirLogic technician.
      </p>
    </div>
  </div>
</body>
</html>`;

    // 3. Send through the provider. Only report success when Resend accepts the message.
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: `AirLogic Billing <${FROM_EMAIL}>`,
        to: [to_email],
        subject: `Invoice ${inv.number} from AirLogic`,
        html,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return json({ error: data.message || `Email provider error (${res.status})` }, 502);

    return json({ success: true, id: data.id, sent_to: to_email });
  } catch (err) {
    return json({ error: (err as Error).message || "Unexpected error" }, 500);
  }
});
