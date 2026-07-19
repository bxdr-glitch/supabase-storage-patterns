import { createClient } from "npm:@supabase/supabase-js@2";

type StorageObjectRecord = {
  bucket_id: string;
  name: string;
  metadata?: {
    mimetype?: string;
  } | null;
};

type StorageWriteWebhook = {
  type: "INSERT" | "UPDATE";
  table: "objects";
  schema: "storage";
  record: StorageObjectRecord;
  old_record: StorageObjectRecord | null;
};

const SUPABASE_URL = requireEnv("SUPABASE_URL");
const SUPABASE_SERVICE_ROLE_KEY = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
const WEBHOOK_SECRET = requireEnv("WEBHOOK_SECRET");
const AVATAR_BUCKET = "avatars";
const SOURCE_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/avatar\.jpg$/i;

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  if (!safeEqual(request.headers.get("x-webhook-secret") ?? "", WEBHOOK_SECRET)) {
    return json({ error: "Unauthorized" }, 401);
  }

  let payload: StorageWriteWebhook;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Expected a JSON webhook payload" }, 400);
  }

  const object = payload.record;
  if (
    (payload.type !== "INSERT" && payload.type !== "UPDATE") ||
    payload.schema !== "storage" ||
    payload.table !== "objects" ||
    !object
  ) {
    return json({ error: "Unexpected webhook payload" }, 400);
  }

  if (
    object.bucket_id !== AVATAR_BUCKET ||
    !SOURCE_NAME.test(object.name) ||
    (object.metadata?.mimetype &&
      object.metadata.mimetype !== "image/jpeg")
  ) {
    return json({ skipped: true });
  }

  const outputPath = object.name.replace(/avatar\.jpg$/i, "avatar_512.jpg");
  const bucket = admin.storage.from(AVATAR_BUCKET);

  const { data: resizedImage, error: resizeError } = await bucket.download(
    object.name,
    {
      transform: {
        width: 512,
        height: 512,
        resize: "cover",
        quality: 80,
        format: "origin",
      },
    },
  );

  if (resizeError || !resizedImage) {
    console.error("Avatar resize failed", {
      path: object.name,
      message: resizeError?.message,
    });
    return json({ error: "Could not resize image" }, 500);
  }

  const { error: uploadError } = await bucket.upload(
    outputPath,
    await resizedImage.arrayBuffer(),
    {
      contentType: "image/jpeg",
      cacheControl: "3600",
      upsert: true,
    },
  );

  if (uploadError) {
    console.error("Could not save resized avatar", {
      path: outputPath,
      message: uploadError.message,
    });
    return json({ error: "Could not save resized image" }, 500);
  }

  return json({
    sourcePath: object.name,
    outputPath,
    width: 512,
    height: 512,
  });
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

function safeEqual(left: string, right: string): boolean {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  if (leftBytes.length !== rightBytes.length) return false;

  let difference = 0;
  for (let index = 0; index < leftBytes.length; index += 1) {
    difference |= leftBytes[index] ^ rightBytes[index];
  }
  return difference === 0;
}

function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}
