import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

// Manager-only account actions: set a new password, or delete an account.
// The service key stays on the server. Passwords are never stored or logged.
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
    if (me?.role !== "manager") return json({ error: "Only managers can do this." }, 403);

    const body = await req.json();
    const action = body.action || "set_password";
    const user_id = body.user_id;
    if (!user_id) return json({ error: "user_id is required" }, 400);

    if (action === "set_password") {
      const password = body.password;
      if (typeof password !== "string") return json({ error: "password is required" }, 400);
      if (password.length < 8) return json({ error: "Password needs at least 8 characters." }, 422);
      const { error } = await admin.auth.admin.updateUserById(user_id, { password });
      if (error) return json({ error: error.message }, 400);
      try { await admin.auth.admin.signOut(user_id, "global"); } catch (_) { /* best effort */ }
      return json({ success: true });
    }

    if (action === "delete") {
      if (user_id === u.user.id) return json({ error: "You cannot delete your own account." }, 422);
      const { data: target } = await admin.from("profiles").select("role").eq("id", user_id).maybeSingle();
      if (target?.role === "manager") {
        const { count } = await admin.from("profiles").select("id", { count: "exact", head: true }).eq("role", "manager").neq("id", user_id);
        if (!count) return json({ error: "There must be at least one manager." }, 422);
      }
      // An account with work history is kept (deactivate it instead) so reports and visits keep their technician.
      const tables: [string, string][] = [["service_visits", "technician_id"], ["service_visits", "senior_technician_id"], ["service_jobs", "technician_id"]];
      for (const [t, c] of tables) {
        const { count } = await admin.from(t).select("id", { count: "exact", head: true }).eq(c, user_id);
        if (count) return json({ error: "This person has visits or jobs on record, so the account cannot be deleted. Deactivate it instead.", has_history: true }, 409);
      }
      await admin.from("notifications").delete().eq("recipient_id", user_id);
      await admin.from("profiles").delete().eq("id", user_id);
      const { error } = await admin.auth.admin.deleteUser(user_id);
      if (error) return json({ error: /foreign key|violates/i.test(error.message) ? "This person has records in the system, so the account cannot be deleted. Deactivate it instead." : error.message }, 400);
      return json({ success: true });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: "Could not complete the request." }, 500);
  }
});
