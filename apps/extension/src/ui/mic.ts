// Microphone permission for the extension origin. The offscreen document cannot show Chrome's permission
// prompt, so the user grants it once from a visible extension page (options page or permission.html);
// the grant then applies to the offscreen document, which shares the extension origin.

export type MicPermission = "granted" | "denied" | "prompt" | "unknown";

export async function micPermission(): Promise<MicPermission> {
  try {
    const st = await navigator.permissions.query({ name: "microphone" as PermissionName });
    return st.state as MicPermission;
  } catch {
    return "unknown";
  }
}

export async function requestMicAccess(): Promise<{ ok: boolean; error?: string }> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    stream.getTracks().forEach((t) => t.stop());
    return { ok: true };
  } catch (e) {
    const name = (e as DOMException)?.name;
    if (name === "NotAllowedError") {
      return { ok: false, error: "Microphone access was blocked. Allow it from the site settings icon in the address bar, then try again." };
    }
    if (name === "NotFoundError") return { ok: false, error: "No microphone was found." };
    return { ok: false, error: (e as Error).message || String(e) };
  }
}
