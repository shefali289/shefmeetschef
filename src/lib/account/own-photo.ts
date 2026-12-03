import "server-only";

/** True for "<userId>/<name>" with no empty, "." or ".." segments: a photo in the user's own folder. */
export function isOwnPhotoPath(path: unknown, userId: string): path is string {
  if (typeof path !== "string" || !path.startsWith(`${userId}/`)) return false;
  const rest = path.slice(userId.length + 1).split("/");
  return rest.every((seg) => seg !== "" && seg !== "." && seg !== "..");
}
