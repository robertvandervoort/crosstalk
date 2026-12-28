import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { download, importFromUrl, isPublicAddress, type Download } from "./remote";

const card = { spec: "chara_card_v2", data: { name: "Ann", description: "D" } };
const gif = Buffer.from("GIF89a-------");

/** Stands in for the internet: maps addresses to replies, and records what was asked for. */
function fakeWeb(pages: Record<string, unknown>) {
  const asked: string[] = [];
  const get: Download = async (url) => {
    asked.push(url);
    if (!(url in pages)) throw new Error(`unexpected request: ${url}`);
    const page = pages[url];
    return Buffer.isBuffer(page) ? page : Buffer.from(JSON.stringify(page));
  };
  return { get, asked };
}

describe("isPublicAddress", () => {
  it("rejects private, local and tunnelled addresses", () => {
    for (const a of ["127.0.0.1", "10.10.0.5", "192.168.1.90", "172.17.0.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "::1", "::ffff:127.0.0.1", "fd00::1", "fe80::1", "2002:7f00:1::", "not-an-ip"])
      expect(isPublicAddress(a), a).toBe(false);
    for (const a of ["1.1.1.1", "172.67.1.1", "2606:4700::1111"]) expect(isPublicAddress(a), a).toBe(true);
  });
});

describe("importFromUrl", () => {
  it.each([
    ["https://aicharactercards.com/cards/151", "https://api.aicharactercards.com/api/cards/151/download?format=st"],
    ["https://aicharactercards.com/charactercards/sci-fi/ann/lara/", "https://aicharactercards.com/wp-json/pngapi/v1/image/ann/lara"],
    ["https://lobehub.com/zh/agent/coach?x=1", "https://chat-agents.lobehub.com/coach.json"],
    ["https://github.com/o/r/blob/main/cards/ann.json", "https://raw.githubusercontent.com/o/r/main/cards/ann.json"],
    ["example.com/ann.json", "https://example.com/ann.json"],
  ])("finds the file for %s", async (link, file) => {
    const web = fakeWeb({ [file]: card });
    expect((await importFromUrl(link, web.get))[0]!.name).toBe("Ann");
    expect(web.asked).toEqual([file]);
  });

  it("unwraps Pygmalion exports and downloads the linked portrait", async () => {
    const id = "322ce482-2762-4586-9738-db015b70d315";
    const web = fakeWeb({
      [`https://server.pygmalion.chat/api/export/character/${id}/v2`]: {
        character: { ...card, data: { ...card.data, avatar: "https://assets.pygmalion.chat/a" } },
      },
      "https://assets.pygmalion.chat/a": gif,
    });
    const [c] = await importFromUrl(`https://pygmalion.chat/character/${id}`, web.get);
    expect(c!.avatar?.mimeType).toBe("image/gif");
  });

  it("still imports when the linked portrait cannot be downloaded", async () => {
    const linked = { ...card, data: { ...card.data, avatar: "https://gone.example/a.png" } };
    const [c] = await importFromUrl("https://example.com/a.json", fakeWeb({ "https://example.com/a.json": linked }).get);
    expect(c).toMatchObject({ name: "Ann", avatar: null });
  });

  it("explains links it cannot use", async () => {
    const web = fakeWeb({ "https://example.com/": Buffer.from("\n<!doctype html><p>Hi") });
    await expect(importFromUrl("https://chub.ai/characters/a/b", web.get)).rejects.toThrow(/Chub blocks/);
    await expect(importFromUrl("https://realm.risuai.net/", web.get)).rejects.toThrow(/not a character page/);
    await expect(importFromUrl("https://example.com", web.get)).rejects.toThrow(/web page/);
    await expect(importFromUrl("http://", web.get)).rejects.toThrow(/not a valid link/);
  });
});

describe("download", () => {
  let server: Server;
  let base: string;
  const local = { maxBytes: 100, isAllowed: () => true };

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === "/ok") return void res.end("hello");
      if (req.url === "/hop") return void res.writeHead(302, { Location: "/ok" }).end();
      if (req.url === "/loop") return void res.writeHead(302, { Location: "/loop" }).end();
      if (req.url === "/file") return void res.writeHead(302, { Location: "file:///etc/passwd" }).end();
      if (req.url === "/big") {
        // Sent in pieces, so there is no declared length to check.
        res.write("x".repeat(80));
        return void res.end("x".repeat(80));
      }
      res.writeHead(429).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => server.close());

  it("follows redirects and enforces its limits", async () => {
    expect((await download(`${base}/hop`, local)).toString()).toBe("hello");
    await expect(download(`${base}/loop`, local)).rejects.toThrow(/too many times/);
    await expect(download(`${base}/file`, local)).rejects.toThrow(/Only http/);
    await expect(download(`${base}/big`, local)).rejects.toThrow(/larger than/);
    await expect(download(`${base}/busy`, local)).rejects.toThrow(/limiting downloads/);
  });

  it("refuses private addresses, given directly, by name, or through a redirect", async () => {
    const localhost = base.replace("127.0.0.1", "localhost");
    await expect(download(`${base}/ok`, { maxBytes: 100 })).rejects.toThrow(/private network/);
    await expect(download(`${localhost}/ok`, { maxBytes: 100 })).rejects.toThrow(/private network/);
    let checks = 0;
    const firstHopOnly = { maxBytes: 100, isAllowed: () => checks++ === 0 };
    await expect(download(`${base}/hop`, firstHopOnly)).rejects.toThrow(/private network/);
  });
});
