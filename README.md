# Supabase Storage Patterns

Examples for avatar uploads, private files, signed URLs, and image resizing.

License: [MIT](LICENSE) (Copyright (c) 2026 Rami Badr)

```text
patterns/
  01-avatar-upload-with-rls.sql
  02-signed-url-private-files.ts
  03-image-resize-on-upload.ts
app/
  upload-helper.ts
```

## Path-based access

Use the authenticated user's ID as the first path segment:

```text
avatars/{user_id}/avatar.jpg
private-documents/{user_id}/receipt.pdf
```

This makes the ownership check simple:

```sql
bucket_id = 'private-documents'
and (storage.foldername(name))[1] = (select auth.uid())::text
```

The avatar policy is more restrictive. It only allows
`{user_id}/avatar.jpg`, so a user cannot add other files to the folder.

The path convention does not enforce access on its own. The Storage RLS policy
must compare the path with `auth.uid()`.

## Store paths instead of URLs

Store the object path in the database:

```text
0d64...a810/avatar.jpg
```

Signed URLs expire. Public URL hosts can change when moving buckets, projects,
custom domains, or CDNs. Object paths can be resolved when the file is shown:

```ts
const avatarUrl = getResizedAvatarUrl(supabase, profile.avatar_path);
const receiptUrl = await getPrivateDocumentUrl(
  supabase,
  receipt.storage_path,
);
```

## Avatar bucket

Run
[`patterns/01-avatar-upload-with-rls.sql`](patterns/01-avatar-upload-with-rls.sql)
in the Supabase SQL editor.

The script creates a public `avatars` bucket with a 5 MiB JPEG limit. Users can
insert or update only their own `{user_id}/avatar.jpg` object.

Add an avatar path column if the profiles table does not have one:

```sql
alter table public.profiles
add column if not exists avatar_path text;
```

The profiles table also needs an RLS policy that allows users to update their
own row.

## Expo upload helper

Install the dependencies:

```sh
npx expo install expo-image-picker expo-image-manipulator expo-file-system
npm install @supabase/supabase-js
```

Copy [`app/upload-helper.ts`](app/upload-helper.ts) into the Expo app.

`pickAndUploadAvatar()` selects an image, resizes it to at most 1600 pixels
wide, compresses it as JPEG, uploads it as an `ArrayBuffer`, and writes the
object path to `profiles.avatar_path`.

```ts
const result = await pickAndUploadAvatar(supabase);

if (!result.cancelled) {
  console.log(result.path);
}
```

## Private files

Create the private bucket and upload policy:

```sql
insert into storage.buckets (id, name, public, file_size_limit)
values ('private-documents', 'private-documents', false, 10485760)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit;

drop policy if exists "Users upload their own private documents"
on storage.objects;

create policy "Users upload their own private documents"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'private-documents'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
```

Copy
[`patterns/02-signed-url-private-files.ts`](patterns/02-signed-url-private-files.ts)
to:

```text
supabase/functions/private-file-url/index.ts
```

Deploy the function:

```sh
supabase functions deploy private-file-url
```

The function checks the caller with `auth.getUser()`, verifies ownership from
the path, and creates a signed URL that expires in 10 to 300 seconds. Shared
files should use a database ownership check instead of the path check.

## Resize webhook

Copy
[`patterns/03-image-resize-on-upload.ts`](patterns/03-image-resize-on-upload.ts)
to:

```text
supabase/functions/resize-avatar/index.ts
```

Set a webhook secret and deploy:

```sh
supabase secrets set WEBHOOK_SECRET="use-a-long-random-value"
supabase functions deploy resize-avatar --no-verify-jwt
```

Create a Database Webhook for `INSERT` and `UPDATE` events on
`storage.objects`.

```text
URL: https://<project-ref>.supabase.co/functions/v1/resize-avatar
Header: x-webhook-secret: <WEBHOOK_SECRET>
```

`UPDATE` is needed because replacing an avatar with `upsert: true` may update
the existing object.

The function accepts `{uuid}/avatar.jpg`, creates a 512x512 JPEG, and saves it
as `{uuid}/avatar_512.jpg`. Other paths are ignored, including the resized
output path.

Supabase Storage image transformations require the Pro plan or higher. Replace
the transformed `download()` call with another image processor if the feature
is unavailable.

## Security notes

- Keep avatars and private documents in separate buckets.
- Keep `SUPABASE_SERVICE_ROLE_KEY` out of client code.
- Check ownership before using the service role.
- Use short expiration times for signed URLs.
- Validate file paths, MIME types, and sizes.
- Authenticate webhook requests.

## License

This project is licensed under the [MIT License](LICENSE). Copyright (c) 2026 Rami Badr.
