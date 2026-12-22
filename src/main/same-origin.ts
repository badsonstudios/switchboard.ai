/**
 * Is `url` a page of `origin`, our own? Compared as origins and never as text:
 * `http://127.0.0.1:5341@evil.example/` starts with ours and is a page of another
 * host, which would be given our preload and everything it may do.
 */
export function isSameOrigin(url: string, origin: string | null): boolean {
  if (!origin) return false;
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}
