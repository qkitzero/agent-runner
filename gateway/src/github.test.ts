import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { test } from "node:test";
import { appJwt, loadGithubApp } from "./github.ts";

const NOW = 1_800_000_000;

test("signs a short-lived app token with the private key", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
  const app = loadGithubApp("12345", Buffer.from(pem).toString("base64"));

  const [header, payload, signature] = appJwt(app, NOW).split(".");

  assert.deepEqual(JSON.parse(Buffer.from(header ?? "", "base64url").toString()), {
    alg: "RS256",
    typ: "JWT",
  });
  assert.deepEqual(JSON.parse(Buffer.from(payload ?? "", "base64url").toString()), {
    iat: NOW - 60,
    exp: NOW + 540,
    iss: "12345",
  });
  assert.ok(
    createVerify("RSA-SHA256")
      .update(`${header}.${payload}`)
      .verify(publicKey, signature ?? "", "base64url"),
  );
});

test("rejects a private key that is not valid", () => {
  assert.throws(() => loadGithubApp("12345", Buffer.from("not a key").toString("base64")));
});
