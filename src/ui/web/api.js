/**
 * Pembungkus fetch untuk API dashboard. Request non-GET selalu membawa header `X-Reels-UI: 1` dan body JSON
 * (server menolak dengan 403 kalau tidak ada). Respons error `{ error }` dilempar sebagai Error berbahasa Indonesia;
 * `error.status` dan `error.data` (body lengkap, mis. `pages` pada 409 Instagram) ikut disertakan.
 */

/** Error dari API dengan status HTTP dan body asli. */
export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

async function request(method, path, body) {
  const init = { method, headers: { Accept: "application/json" } };
  if (method !== "GET") {
    init.headers["X-Reels-UI"] = "1";
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body ?? {});
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError("Tidak bisa menghubungi server dashboard. Pastikan `npm run ui` masih berjalan.", 0, null);
  }
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const message =
      data && typeof data.error === "string" && data.error
        ? data.error
        : `Server membalas ${res.status}${res.statusText ? ` (${res.statusText})` : ""}.`;
    throw new ApiError(message, res.status, data);
  }
  return data;
}

export const api = {
  get: (path) => request("GET", path),
  post: (path, body) => request("POST", path, body),
  put: (path, body) => request("PUT", path, body),
  del: (path, body) => request("DELETE", path, body),
};

/** Encode satu segmen path (id video, slug, dsb.). */
export const seg = (value) => encodeURIComponent(String(value));
