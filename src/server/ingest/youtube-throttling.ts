export function isYouTubeThrottled(error: unknown): boolean {
  return error instanceof Error && (
    /YouTube HTTP 429|too many requests from this IP|confirm you.re not a bot|unusual traffic/i.test(error.message)
    || isYouTubeThrottled(error.cause)
  );
}

export async function fetchYouTube(input: RequestInfo | URL, init?: RequestInit) {
  const response = await fetch(input, init);
  if (response.status === 429 || response.url.includes("/sorry/")) {
    throw new Error(response.status === 429 ? "YouTube HTTP 429" : "YouTube reported unusual traffic");
  }
  return response;
}
