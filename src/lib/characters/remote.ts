import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

import {
  MAX_AVATAR_BYTES,
  MAX_FILE_BYTES,
  parseCharacterFile,
  toImage,
  type ImportedCharacter,
} from "./cards";

/** Imports characters from a pasted link: a page on a supported site, or a direct file link. */

const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 120_000;
const MAX_REMOTE_AVATARS = 20;
const USER_AGENT = "Crosstalk/0.1 (self-hosted character importer)";

const PRIVATE_ADDRESS =
  "This link points to a private network address. Download the file and choose it instead.";

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  blocked.addSubnet(network, prefix, "ipv4");
// Tunnelling ranges that can carry a private IPv4 address inside a public-looking one.
blocked.addSubnet("2001::", 32, "ipv6");
blocked.addSubnet("2002::", 16, "ipv6");

const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  return family === 6 && globalV6.check(address, "ipv6") && !blocked.check(address, "ipv6");
}

class HttpError extends Error {
  constructor(readonly status: number) {
    super(
      status === 404 || status === 410
        ? "Nothing was found at this link. The character may have been removed."
        : status === 429
          ? "This site is limiting downloads, which can happen when you get the same card twice. Try again in 30 minutes."
          : status === 401 || status === 403
            ? "This site refused the download. Download the card in your browser and choose the file instead."
            : `This site returned an error (${status}).`,
    );
  }
}

type DownloadOptions = {
  maxBytes: number;
  /** Replaced in tests, which use a server on this machine. */
  isAllowed?: (address: string) => boolean;
};

export type Download = (url: string, options: DownloadOptions) => Promise<Buffer>;

function requestOnce(
  url: URL,
  signal: AbortSignal,
  { maxBytes, isAllowed = isPublicAddress }: DownloadOptions,
): Promise<{ redirect: string } | { body: Buffer }> {
  // Checking inside the lookup means the address that was checked is the one connected to.
  const lookup: LookupFunction = (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(new Error("This site could not be found."), "");
      const allowed = addresses.filter((a) => isAllowed(a.address));
      if (!allowed.length) return callback(new Error(PRIVATE_ADDRESS), "");
      if (options.all) return callback(null, allowed);
      callback(null, allowed[0]!.address, allowed[0]!.family);
    });
  };

  return new Promise((resolve, reject) => {
    // Literal addresses never reach the lookup.
    const literal = url.hostname.replace(/^\[|\]$/g, "");
    if (isIP(literal) && !isAllowed(literal)) return reject(new Error(PRIVATE_ADDRESS));

    const client = url.protocol === "https:" ? https : http;
    const req = client.get(
      url,
      { lookup, signal, agent: false, headers: { "User-Agent": USER_AGENT, Accept: "*/*" } },
      (res) => {
        const status = res.statusCode ?? 0;
        const fail = (err: Error) => {
          reject(err);
          req.destroy();
        };
        if (status >= 300 && status < 400 && res.headers.location) {
          resolve({ redirect: res.headers.location });
          req.destroy();
          return;
        }
        if (status !== 200) return fail(new HttpError(status));

        const tooLarge = () =>
          fail(new Error(`This file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`));
        if (Number(res.headers["content-length"] ?? 0) > maxBytes) return tooLarge();
        const parts: Buffer[] = [];
        let size = 0;
        res.on("data", (part: Buffer) => {
          size += part.length;
          if (size > maxBytes) return tooLarge();
          parts.push(part);
        });
        res.on("end", () => resolve({ body: Buffer.concat(parts) }));
        res.on("error", reject);
      },
    );
    req.on("error", (err) =>
      reject(signal.aborted ? new Error("This site took too long to respond.") : err),
    );
  });
}

export const download: Download = async (start, options) => {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = new URL(start);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("Only http and https links can be imported.");
    }
    const result = await requestOnce(url, signal, options);
    if ("body" in result) return result.body;
    url = new URL(result.redirect, url);
  }
  throw new Error("This link redirects too many times.");
};

const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i;

function parseLink(input: string): URL {
  const text = input.trim();
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    throw new Error("This is not a valid link.");
  }
}

async function fetchCard(url: URL, get: Download): Promise<Buffer> {
  const file = (address: string) => get(address, { maxBytes: MAX_FILE_BYTES });
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const parts = url.pathname.split("/").filter(Boolean);
  const notACharacter = () => new Error("This link is not a character page. Open the character first.");

  switch (host) {
    case "chub.ai":
    case "venus.chub.ai":
    case "characterhub.org":
      throw new Error(
        "Chub blocks downloads by other apps. Download the card in your browser, then choose the file.",
      );
    case "janitorai.com":
    case "character.ai":
      throw new Error("This site does not offer character card downloads.");

    case "realm.risuai.net": {
      const id = parts[0] === "character" ? parts[1] : undefined;
      if (!id || !/^[0-9a-f-]{32,64}$/i.test(id)) throw notACharacter();
      const base = "https://realm.risuai.net/api/v1/download";
      try {
        return await file(`${base}/png-v3/${id}`);
      } catch (err) {
        // Cards with extra assets are offered as CharX only.
        if (err instanceof HttpError && err.status === 403) return file(`${base}/charx-v3/${id}`);
        throw err;
      }
    }

    case "pygmalion.chat": {
      const id = UUID.exec(url.pathname)?.[0];
      if (!id) throw notACharacter();
      const body = await file(`https://server.pygmalion.chat/api/export/character/${id}/v2`);
      const { character } = JSON.parse(body.toString("utf8")) as { character?: unknown };
      return Buffer.from(JSON.stringify(character ?? null));
    }

    case "aicharactercards.com": {
      if (parts[0] === "cards" && /^\d+$/.test(parts[1] ?? "")) {
        return file(`https://api.aicharactercards.com/api/cards/${parts[1]}/download?format=st`);
      }
      // Links from before the site's redesign end in /author/title.
      if (parts.length < 2) throw notACharacter();
      return file(`https://aicharactercards.com/wp-json/pngapi/v1/image/${parts.slice(-2).join("/")}`);
    }

    case "lobehub.com":
    case "lobechat.com": {
      const at = parts.findIndex((p) => /^(agents?|assistants?)$/.test(p));
      const id = at >= 0 ? parts[at + 1] : undefined;
      if (!id) throw notACharacter();
      return file(`https://chat-agents.lobehub.com/${id}.json`);
    }

    case "github.com":
      if (parts[2] === "blob") {
        const path = [...parts.slice(0, 2), ...parts.slice(3)].join("/");
        return file(`https://raw.githubusercontent.com/${path}`);
      }
  }
  return file(url.href);
}

export async function importFromUrl(
  input: string,
  get: Download = download,
): Promise<ImportedCharacter[]> {
  const file = await fetchCard(parseLink(input), get);
  if (/^\s*</.test(file.toString("latin1", 0, 200))) {
    throw new Error("This link opens a web page, not a character file. Use the page's download link.");
  }
  const characters = parseCharacterFile(file);

  await Promise.all(
    characters
      .filter((c) => !c.avatar && c.remoteAvatar)
      .slice(0, MAX_REMOTE_AVATARS)
      .map(async (c) => {
        // A missing portrait should not stop the import; the preview says so.
        const image = await get(c.remoteAvatar!, { maxBytes: MAX_AVATAR_BYTES }).catch(() => null);
        c.avatar = toImage(image);
      }),
  );
  return characters;
}
