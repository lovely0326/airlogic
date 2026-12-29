import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

// Lets a signed-in MANAGER set a new password for another person.
// The service key stays on the server. The password is never stored or logged.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  try {
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!jwt) return json({ error: "Sign in required" }, 401);
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
    const { data: u, error: ue } = await userClient.auth.getUser(jwt);
    if (ue || !u?.user) return json({ error: "Sign in required" }, 401);

    const admin = createClient(SUPABASE_URL, SERVICE_KEY);
    const { data: me } = await admin.from("profiles").select("role").eq("id", u.user.id).maybeSingle();
    if (me?.role !== "manager") return json({ error: "Only managers can change passwords." }, 403);

    const { user_id, password } = await req.json();
    if (!user_id || typeof password !== "string") return json({ error: "user_id and password are required" }, 400);
    if (password.length < 8) return json({ error: "Password needs at least 8 characters." }, 422);

    const { error } = await admin.auth.admin.updateUserById(user_id, { password });
    if (error) return json({ error: error.message }, 400);
    // Sign the person out of their other devices so the old password stops working everywhere.
    try { await admin.auth.admin.signOut(user_id, "global"); } catch (_) { /* best effort */ }
    return json({ success: true });
  } catch (e) {
    return json({ error: "Could not change the password." }, 500);
  }
});
