import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = requireEnv("SUPABASE_URL");
const SUPABASE_ANON_KEY = requireEnv("SUPABASE_ANON_KEY");
const SUPABASE_SERVICE_ROLE_KEY = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
const BUCKET = "private-documents";
const MAX_EXPIRY_SECONDS = 300;

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const responseHeaders = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "authorization, content-type",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
      },
    });
  }

  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) {
    return json({ error: "Missing bearer token" }, 401);
  }

  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const {
    data: { user },
    error: authError,
  } = await userClient.auth.getUser();

  if (authError || !user) {
    return json({ error: "Invalid session" }, 401);
  }

  let body: { path?: unknown; expiresIn?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "Expected a JSON request body" }, 400);
  }

  if (typeof body.path !== "string" || !isSafeObjectPath(body.path)) {
    return json({ error: "Invalid object path" }, 400);
  }

  if (!body.path.startsWith(`${user.id}/`)) {
    return json({ error: "Forbidden" }, 403);
  }

  const requestedExpiry =
    typeof body.expiresIn === "number" ? Math.floor(body.expiresIn) : 60;
  const expiresIn = Math.min(Math.max(requestedExpiry, 10), MAX_EXPIRY_SECONDS);

  const { data, error } = await admin.storage
    .from(BUCKET)
    .createSignedUrl(body.path, expiresIn);

  if (error) {
    console.error("Could not sign private object", {
      path: body.path,
      message: error.message,
    });
    return json({ error: "File not found" }, 404);
  }

  return json({
    path: body.path,
    signedUrl: data.signedUrl,
    expiresIn,
  });
});

function isSafeObjectPath(path: string): boolean {
  const segments = path.split("/");
  return (
    path.length <= 1024 &&
    segments.length >= 2 &&
    segments.every(
      (segment) =>
        segment.length > 0 &&
        segment !== "." &&
        segment !== ".." &&
        !segment.includes("\0"),
    )
  );
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: responseHeaders,
  });
}

function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}
