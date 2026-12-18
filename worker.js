  /*
  Copyright 2026 Noahscratch493

  Licensed under the Apache License, Version 2.0 (the "License");
  you may not use this file except in compliance with the License.
  You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
  */

const CACHE = caches.default;
const RATE_BUCKETS = new Map();

const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...headers
    }
  });

const errorResponse = (message, status = 400) =>
  json({ error: message }, status);

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function validId(value) {
  return /^\d+$/.test(value);
}

function validUsername(value) {
  return /^[a-zA-Z0-9_-]{1,20}$/.test(value);
}

function validOffset(value) {
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value));
}

function cacheKey(key) {
  return new Request(`https://reflective-cache.invalid/${encodeURIComponent(key)}`);
}

async function cachedFetch(key, url, ttl, options = {}) {
  const request = cacheKey(key);

  try {
    const cached = await CACHE.match(request);
    if (cached) return cached;
  } catch {
    // Cache API can be unavailable in some local/test environments.
  }

  let upstream;
  try {
    upstream = await fetch(url, options.fetchOptions || {});
  } catch {
    return errorResponse("Upstream service unavailable", 502);
  }

  const headers = new Headers(upstream.headers);
  headers.delete("set-cookie");

  const response = new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers
  });

  if (upstream.ok && ttl > 0) {
    const cacheHeaders = new Headers(response.headers);
    cacheHeaders.set(
      "Cache-Control",
      `public, max-age=${Math.floor(ttl / SECOND)}`
    );

    const cacheable = new Response(
      await response.clone().arrayBuffer(),
      {
        status: response.status,
        headers: cacheHeaders
      }
    );

    try {
      await CACHE.put(request, cacheable);
    } catch {
      // A cache write failure must not break the proxy response.
    }
  }

  return response;
}

function projectTTL(data) {
  try {
    const value = JSON.parse(data);
    const token = value.project_token;
    if (!token) return 0;

    const timestamp = Number(token.split("_")[0]) * SECOND;

    if (!Number.isFinite(timestamp) || !timestamp) return 0;

    return Math.max(0, timestamp - Date.now() - 5 * SECOND);
  } catch {
    return 0;
  }
}

function rateLimited(request, name, limit, periodSeconds) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const key = `${name}:${ip}`;
  const now = Date.now();

  let bucket = RATE_BUCKETS.get(key);

  if (!bucket || now >= bucket.resetAt) {
    bucket = {
      count: 0,
      resetAt: now + periodSeconds * SECOND
    };
  }

  bucket.count += 1;
  RATE_BUCKETS.set(key, bucket);

  if (RATE_BUCKETS.size > 5000) {
    for (const [entry, value] of RATE_BUCKETS) {
      if (now >= value.resetAt) {
        RATE_BUCKETS.delete(entry);
      }
    }
  }

  return bucket.count > limit;
}

async function scratchJSON(path, cacheId, ttl, dynamicTTL = false) {
  const response = await cachedFetch(
    cacheId,
    `https://api.scratch.mit.edu${path}`,
    ttl
  );

  if (dynamicTTL && response.ok) {
    const body = await response.clone().text();
    const expiry = projectTTL(body);

    if (expiry > 0) {
      const key = cacheKey(cacheId);
      const headers = new Headers(response.headers);

      headers.set(
        "Cache-Control",
        `public, max-age=${Math.floor(expiry / SECOND)}`
      );

      try {
        await CACHE.put(
          key,
          new Response(body, {
            status: response.status,
            headers
          })
        );
      } catch {}
    }
  }

  return response;
}

function withHeaders(response, request, env) {
  const headers = new Headers(response.headers);

  const allowed = env.ALLOW_ORIGINS || "*";

  headers.set("Access-Control-Allow-Origin", allowed);
  headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type");
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Permissions-Policy", "interest-cohort=()");
  headers.set("Content-Security-Policy", "default-src 'self'");

  headers.delete("X-Powered-By");

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

async function handle(request, env) {
  const url = new URL(request.url);
  const pathname = url.pathname;
  

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": env.ALLOW_ORIGINS || "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "86400"
      }
    });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return errorResponse("Method not allowed", 405);
  }

  // Removed proxy routes.
  if (/^\/(cloud-proxy|site-proxy)(\/|$)/.test(pathname)) {
    return new Response("proxy has been removed", {
      status: 404
    });
  }

  // API routes are available under both /api and /proxy.
  const apiPath = pathname.startsWith("/api/")
    ? pathname.slice(4)
    : pathname.startsWith("/proxy/")
      ? pathname.slice(6)
      : null;

  if (apiPath !== null) {
    let match = apiPath.match(/^\/projects\/([^/]+)$/);

    if (match) {
      const id = safeDecode(match[1]);

      if (!id || !validId(id)) {
        return errorResponse("Invalid project ID");
      }

      if (rateLimited(request, "projects", 10, 60)) {
        return errorResponse("Rate limit exceeded", 429);
      }

      return scratchJSON(
        `/projects/${encodeURIComponent(id)}/`,
        `projects/${id}`,
        5 * 60 * SECOND,
        true
      );
    }

    match = apiPath.match(/^\/users\/([^/]+)$/);

    if (match) {
      const username = safeDecode(match[1]);

      if (!username || !validUsername(username)) {
        return errorResponse("Invalid username");
      }

      if (rateLimited(request, "users", 2, 60)) {
        return errorResponse("Rate limit exceeded", 429);
      }

      return scratchJSON(
        `/users/${encodeURIComponent(username)}/`,
        `users/${username}`,
        24 * HOUR
      );
    }

    match = apiPath.match(/^\/studios\/([^/]+)\/projects$/);

    if (match) {
      const id = safeDecode(match[1]);
      const offset = url.searchParams.get("offset") || "0";

      if (!id || !validId(id)) {
        return errorResponse("Invalid studio ID");
      }

      if (!validOffset(offset)) {
        return errorResponse("Invalid offset");
      }

      if (rateLimited(request, "studios", 10, 60)) {
        return errorResponse("Rate limit exceeded", 429);
      }

      return scratchJSON(
        `/studios/${encodeURIComponent(id)}/projects?offset=${encodeURIComponent(offset)}&limit=40`,
        `studios/${id}/${offset}`,
        6 * HOUR
      );
    }

    return new Response("Not found", {
      status: 404
    });
  }

  // Project thumbnails.
  let match = pathname.match(/^\/thumbnails\/([^/]+)$/);

  if (match) {
    const id = safeDecode(match[1]);

    const widthText = url.searchParams.get("width") || "480";
    const heightText = url.searchParams.get("height") || "360";

    const width = Number(widthText);
    const height = Number(heightText);

    if (!id || !validId(id)) {
      return errorResponse("Invalid project ID");
    }

    if (!Number.isInteger(width) || width <= 0 || width > 480) {
      return errorResponse("Width is invalid");
    }

    if (!Number.isInteger(height) || height <= 0 || height > 360) {
      return errorResponse("Height is invalid");
    }

    const wantsWebP = (
      request.headers.get("Accept") || ""
    ).includes("image/webp");

    const format = wantsWebP ? "webp" : "jpeg";

    const imageURL =
      `https://uploads.scratch.mit.edu/projects/thumbnails/${id}.png`;

    let imageResponse;

    try {
      imageResponse = await cachedFetch(
        `thumbnails/${id}/${width}/${height}/${format}`,
        imageURL,
        3 * HOUR,
        {
          fetchOptions: {
            cf: {
              image: {
                width,
                height,
                fit: "cover",
                format
              }
            }
          }
        }
      );
    } catch {
      imageResponse = await cachedFetch(
        `thumbnail-original/${id}`,
        imageURL,
        3 * HOUR
      );
    }

    const headers = new Headers(imageResponse.headers);

    headers.set(
      "Content-Type",
      wantsWebP ? "image/webp" : "image/jpeg"
    );

    headers.set("Vary", "Accept");

    return new Response(imageResponse.body, {
      status: imageResponse.status,
      headers
    });
  }

  // Avatars by username.
  match = pathname.match(/^\/avatars\/by-username\/([^/]+)$/);

  if (match) {
    const username = safeDecode(match[1]);

    if (!username || !validUsername(username)) {
      return errorResponse("Invalid username");
    }

    if (rateLimited(request, "avatars-by-username", 10, 60)) {
      return errorResponse("Rate limit exceeded", 429);
    }

    const userResponse = await scratchJSON(
      `/users/${encodeURIComponent(username)}/`,
      `users/${username}`,
      24 * HOUR
    );

    if (!userResponse.ok) {
      return userResponse;
    }

    let user;

    try {
      user = await userResponse.clone().json();
    } catch {
      return errorResponse("Invalid user response", 502);
    }

    const avatarURL = user?.profile?.images?.["90x90"];

    const avatarMatch = typeof avatarURL === "string"
      ? avatarURL.match(/(\d{2,})_/)
      : null;

    if (!avatarMatch) {
      return errorResponse(
        "Avatar information was not available",
        500
      );
    }

    const avatar = await cachedFetch(
      `avatars/${avatarMatch[1]}`,
      `https://uploads.scratch.mit.edu/users/avatars/${avatarMatch[1]}.png`,
      6 * HOUR
    );

    const headers = new Headers(avatar.headers);

    headers.set("Content-Type", "image/png");

    return new Response(avatar.body, {
      status: avatar.status,
      headers
    });
  }

  // Avatars by user ID.
  match = pathname.match(/^\/avatars\/([^/]+)$/);

  if (match) {
    const id = safeDecode(match[1]);

    if (!id || !validId(id)) {
      return errorResponse("Invalid user ID");
    }

    if (rateLimited(request, "avatars-by-id", 10, 60)) {
      return errorResponse("Rate limit exceeded", 429);
    }

    const avatar = await cachedFetch(
      `avatars/${id}`,
      `https://uploads.scratch.mit.edu/users/avatars/${id}.png`,
      6 * HOUR
    );

    const headers = new Headers(avatar.headers);

    headers.set("Content-Type", "image/png");

    return new Response(avatar.body, {
      status: avatar.status,
      headers
    });
  }

  // Scratch translation.
  if (pathname === "/translate/translate") {
    const language = url.searchParams.get("language");
    const text = url.searchParams.get("text");

    if (!language) {
      return errorResponse("Invalid language");
    }

    if (text === null) {
      return errorResponse("Invalid text");
    }

    if (rateLimited(request, "translate", 500, 60)) {
      return json({ result: text }, 429);
    }

    const meaningless =
      /^\d+$/.test(text) ||
      text.length > 100 ||
      text.length <= 1 ||
      /^[a-z&]\d+$/i.test(text) ||
      /[0-9]{15}/.test(text) ||
      /^[a-zA-Z]{25}$/.test(text) ||
      /^[a-z0-9]{100}$/.test(text);

    if (meaningless) {
      return json(
        { result: text },
        200,
        {
          "Cache-Control": "public, max-age=7776000"
        }
      );
    }

    return cachedFetch(
      `translate/${language}/${text}`,
      `https://translate-service.scratch.mit.edu/translate?language=${encodeURIComponent(language)}&text=${encodeURIComponent(text)}`,
      30 * 24 * HOUR
    );
  }

  // Text-to-speech.
  if (pathname === "/tts/synth") {
    const locale = url.searchParams.get("locale");
    const gender = url.searchParams.get("gender");

    let text = url.searchParams.get("text");

    if (!locale) {
      return errorResponse("Unknown locale");
    }

    if (gender !== "male" && gender !== "female") {
      return errorResponse("Invalid gender");
    }

    if (text === null) {
      return errorResponse("Invalid text");
    }

    text = text.substring(0, 128);

    const audio = await cachedFetch(
      `tts/${locale}/${gender}/${text}`,
      `https://synthesis-service.scratch.mit.edu/synth?locale=${encodeURIComponent(locale)}&gender=${encodeURIComponent(gender)}&text=${encodeURIComponent(text)}`,
      7 * 24 * HOUR
    );

    const headers = new Headers(audio.headers);

    headers.set("Content-Type", "audio/mpeg");

    return new Response(audio.body, {
      status: audio.status,
      headers
    });
  }

  // Redirect the homepage to cattymod.app/docs/reflect
if (pathname === "/") {
  return Response.redirect("https://cattymod.app/docs/reflect", 302);
}
  return new Response("Not found", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8"
    }
  });
}

export default {
  async fetch(request, env) {
    try {
      const response = await handle(request, env);

      return withHeaders(response, request, env);
    } catch (error) {
      return withHeaders(
        new Response("Internal server error", {
          status: 500
        }),
        request,
        env
      );
    }
  }
};
