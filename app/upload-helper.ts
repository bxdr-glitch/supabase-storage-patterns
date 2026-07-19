import type { SupabaseClient } from "@supabase/supabase-js";
import { File } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import {
  manipulateAsync,
  SaveFormat,
} from "expo-image-manipulator";

const AVATAR_BUCKET = "avatars";
const MAX_SOURCE_WIDTH = 1600;

export type AvatarUploadResult =
  | { cancelled: true }
  | {
      cancelled: false;
      path: string;
    };

export async function pickAndUploadAvatar(
  supabase: SupabaseClient,
): Promise<AvatarUploadResult> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new Error("Photo library permission is required to choose an avatar");
  }

  const selection = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 1,
  });

  if (selection.canceled) {
    return { cancelled: true };
  }

  const asset = selection.assets[0];
  if (!asset) {
    throw new Error("Image picker returned no asset");
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    throw new Error("You must be signed in to upload an avatar");
  }

  const image = await manipulateAsync(
    asset.uri,
    [{ resize: { width: Math.min(asset.width, MAX_SOURCE_WIDTH) } }],
    {
      compress: 0.82,
      format: SaveFormat.JPEG,
    },
  );

  const bytes = await new File(image.uri).arrayBuffer();
  const path = `${user.id}/avatar.jpg`;

  const { error: uploadError } = await supabase.storage
    .from(AVATAR_BUCKET)
    .upload(path, bytes, {
      contentType: "image/jpeg",
      cacheControl: "3600",
      upsert: true,
    });

  if (uploadError) {
    throw new Error(`Avatar upload failed: ${uploadError.message}`);
  }

  const { error: profileError } = await supabase
    .from("profiles")
    .update({ avatar_path: path })
    .eq("id", user.id);

  if (profileError) {
    throw new Error(`Could not save avatar path: ${profileError.message}`);
  }

  return {
    cancelled: false,
    path,
  };
}

export function getPublicAvatarUrl(
  supabase: SupabaseClient,
  path: string,
): string {
  return supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl;
}

export function getResizedAvatarUrl(
  supabase: SupabaseClient,
  sourcePath: string,
): string {
  const resizedPath = sourcePath.replace(/\/avatar\.jpg$/i, "/avatar_512.jpg");
  return getPublicAvatarUrl(supabase, resizedPath);
}

export async function getPrivateDocumentUrl(
  supabase: SupabaseClient,
  path: string,
  expiresIn = 60,
): Promise<string> {
  const { data, error } = await supabase.functions.invoke<{
    signedUrl: string;
  }>("private-file-url", {
    body: { path, expiresIn },
  });

  if (error || !data?.signedUrl) {
    throw new Error(error?.message ?? "Could not create a private file URL");
  }

  return data.signedUrl;
}
