import assert from "node:assert/strict";
import { connect, type AddressInfo } from "node:net";
import { test } from "node:test";
import { CUSTOMER_ID } from "@qedi/shared/node";
import { buildApp } from "./app";
import { createPasskeys } from "./passkeys";
import { browser, signedIn, softwarePasskey } from "./test-passkey";
import { MIN, T0, makeDeps } from "./test-helpers";

const later = (minutes: number) => new Date(T0.getTime() + minutes * MIN);

/** Signs in with the demo button and adds a passkey from that session, over HTTP. */
async function withPasskey(app: Parameters<typeof browser>[0]) {
  const b = await signedIn(app);
  const passkey = softwarePasskey();
  const options = (await b.post("/api/webauthn/register/options")).json();
  assert.deepEqual((await b.post("/api/webauthn/register/verify", passkey.register(options))).json(), { ok: true, credential_id: passkey.id });
  return { b, passkey };
}

test("a passkey added from a fresh session signs the customer back in to the same account after sign-out", async () => {
  const k = makeDeps();
  const { app, bank } = buildApp(k.deps);
  const b = browser(app);

  assert.deepEqual((await b.get("/api/session")).json(), { signed_in: false });
  assert.equal((await b.get("/api/rules")).json().error.code, "SIGN_IN_REQUIRED");
  assert.equal((await b.post("/api/webauthn/register/options")).json().error.code, "SIGN_IN_REQUIRED");
  assert.equal((await b.get("/api/payments")).statusCode, 200);   // the console's shared list stays open, as before

  const first = (await b.post("/api/session/demo")).json();
  assert.deepEqual([first.signed_in, first.customer_id, first.method, first.passkeys], [true, CUSTOMER_ID, "demo", 0]);
  const demoCookie = b.cookie!;
  assert.match(demoCookie, /^qedi_session_5173=/);
  assert.equal((await b.get("/api/rules")).statusCode, 200);

  const passkey = softwarePasskey();
  const options = (await b.post("/api/webauthn/register/options")).json();
  assert.deepEqual(options.authenticatorSelection, { residentKey: "required", userVerification: "required", requireResidentKey: true });
  assert.equal(options.rp.id, "localhost");
  assert.deepEqual((await b.post("/api/webauthn/register/verify", passkey.register(options))).json(), { ok: true, credential_id: passkey.id });
  assert.equal((await b.get("/api/session")).json().passkeys, 1);
  // The demo button added the first passkey; another needs a passkey sign-in (tested below).
  assert.equal((await b.post("/api/webauthn/register/options")).json().error.code, "REAUTH_REQUIRED");

  assert.deepEqual((await b.post("/api/session/signout")).json(), { ok: true });
  assert.equal(b.cookie, undefined);
  b.cookie = demoCookie;   // a browser that kept the old cookie gets nothing with it
  assert.deepEqual((await b.get("/api/session")).json(), { signed_in: false });
  assert.equal((await b.get("/api/rules")).statusCode, 401);
  b.cookie = undefined;

  const login = (await b.post("/api/webauthn/login/options")).json();
  assert.equal(login.userVerification, "required");
  assert.equal(login.allowCredentials, undefined);   // no user name: the browser offers the passkeys it has
  const back = await b.post("/api/webauthn/login/verify", passkey.sign(login));
  assert.equal(back.statusCode, 200);
  assert.deepEqual([back.json().signed_in, back.json().customer_id, back.json().method], [true, CUSTOMER_ID, "passkey"]);
  assert.notEqual(b.cookie, demoCookie);
  assert.equal((await b.get("/api/rules")).statusCode, 200);

  // The bank stores only the token's hash, and the audit feed has no token or assertion.
  const token = b.cookie!.split("=")[1];
  const ids = (k.deps.db.prepare("SELECT id FROM sessions").all() as { id: string }[]).map(r => r.id);
  assert.ok(!ids.includes(token));
  const feed = JSON.stringify(bank.recentEvents());
  assert.ok(!feed.includes(token) && !feed.includes(demoCookie.split("=")[1]));
  assert.deepEqual(bank.recentEvents().filter(e => e.kind.startsWith("session") || e.kind === "passkey.added").map(e => [e.kind, e.subject_id, e.data?.method ?? e.data?.signed_in_with]),
    [["session.started", CUSTOMER_ID, "demo"], ["passkey.added", CUSTOMER_ID, "demo"], ["session.ended", CUSTOMER_ID, "demo"], ["session.started", CUSTOMER_ID, "passkey"]]);
});

test("a sign-in challenge works once and for 5 minutes; another origin, no user verification or an unknown passkey fails", async () => {
  const k = makeDeps();
  const { app } = buildApp(k.deps);
  const { passkey } = await withPasskey(app);
  const options = async () => (await browser(app).post("/api/webauthn/login/options")).json();
  const verify = async (assertion: unknown) => {
    const res = await browser(app).post("/api/webauthn/login/verify", assertion);
    return res.statusCode === 200 ? "signed in" : res.json().error.code;
  };

  const once = passkey.sign(await options());
  assert.equal(await verify(once), "signed in");
  assert.equal(await verify(once), "PASSKEY_INVALID");                                   // reused challenge

  const stale = await options();
  k.setNow(new Date(later(5).getTime() + 1));
  assert.equal(await verify(passkey.sign(stale)), "PASSKEY_INVALID");                    // expired after 5 minutes

  assert.equal(await verify(passkey.sign(await options(), true, "http://localhost:6666")), "PASSKEY_INVALID");   // other origin
  assert.equal(await verify(passkey.sign(await options(), false)), "PASSKEY_INVALID");  // no user verification
  assert.equal(await verify(softwarePasskey().sign(await options())), "PASSKEY_INVALID"); // a passkey the bank never saw

  const b = await signedIn(app);
  const registration = (await b.post("/api/webauthn/register/options")).json();
  assert.equal(await verify(passkey.sign(registration)), "PASSKEY_INVALID");             // a challenge for another ceremony
  assert.equal(await verify({ junk: true }), "PASSKEY_INVALID");
  assert.equal(await verify(passkey.sign(await options())), "signed in");                // the failures spent nothing
});

test("adding a passkey needs a sign-in in the last 5 minutes, and only the session that asked can finish it", async () => {
  const k = makeDeps();
  const { app } = buildApp(k.deps);
  const b = await signedIn(app);
  k.setNow(later(6));
  assert.equal((await b.post("/api/webauthn/register/options")).json().error.code, "REAUTH_REQUIRED");
  assert.equal((await b.get("/api/rules")).statusCode, 200);   // still signed in for everything else

  await b.post("/api/session/demo");   // signs in again: fresh
  const options = (await b.post("/api/webauthn/register/options")).json();
  const passkey = softwarePasskey();
  const other = await signedIn(app);
  assert.equal((await other.post("/api/webauthn/register/verify", passkey.register(options))).json().error.code, "PASSKEY_INVALID");
  assert.equal((await b.post("/api/webauthn/register/verify", passkey.register(options, "http://localhost:6666"))).json().error.code, "PASSKEY_INVALID");

  k.setNow(new Date(later(6).getTime() + 5 * MIN + 1));
  assert.equal((await b.post("/api/webauthn/register/verify", passkey.register(options))).json().error.code, "REAUTH_REQUIRED");
  assert.equal((await b.get("/api/session")).json().passkeys, 0);
});

test("once the account has a passkey, the demo button can't add another: only a passkey sign-in can", async () => {
  const { app } = buildApp(makeDeps().deps);
  const early = await signedIn(app);   // options issued before the customer's first passkey
  const earlyOptions = (await early.post("/api/webauthn/register/options")).json();
  const { passkey } = await withPasskey(app);

  const intruder = softwarePasskey();
  assert.equal((await early.post("/api/webauthn/register/verify", intruder.register(earlyOptions))).json().error.code, "REAUTH_REQUIRED");
  assert.equal((await (await signedIn(app)).post("/api/webauthn/register/options")).json().error.code, "REAUTH_REQUIRED");

  const b = browser(app);
  assert.equal((await b.post("/api/webauthn/login/verify", passkey.sign((await b.post("/api/webauthn/login/options")).json()))).statusCode, 200);
  const second = softwarePasskey();
  const options = (await b.post("/api/webauthn/register/options")).json();
  assert.deepEqual(options.excludeCredentials.map((c: { id: string }) => c.id), [passkey.id]);   // the same passkey isn't offered twice
  assert.deepEqual((await b.post("/api/webauthn/register/verify", second.register(options))).json(), { ok: true, credential_id: second.id });
  assert.equal((await b.get("/api/session")).json().passkeys, 2);
});

test("the session check fails closed: a route that isn't listed as open needs a session", async () => {
  const { app } = buildApp(makeDeps().deps);
  app.get("/api/added-later", async () => ({ ok: true }));
  const out = browser(app);
  assert.equal((await out.get("/api/added-later")).json().error.code, "SIGN_IN_REQUIRED");
  assert.equal((await out.post("/api/cards/rec_x/remove")).json().error.code, "SIGN_IN_REQUIRED");
  assert.equal((await out.get("/api/payments")).statusCode, 200);   // the console's list stays open
  assert.equal((await out.get("/api/no-such-route")).statusCode, 404);
  assert.equal((await (await signedIn(app)).get("/api/added-later")).statusCode, 200);
});

test("an encoded path or an absolute-form target can't skip the origin and session checks", async () => {
  const { app } = buildApp(makeDeps().deps);
  const out = browser(app);
  assert.equal((await out.get("/%61pi/rules")).json().error.code, "SIGN_IN_REQUIRED");   // %61 is "a": the router decodes it
  assert.equal((await out.post("/%61pi/keys/key_x/revoke")).json().error.code, "SIGN_IN_REQUIRED");
  assert.equal((await browser(app, "http://localhost:6666").post("/%61pi/session/demo")).json().error.code, "ORIGIN_NOT_ALLOWED");
  assert.equal((await (await signedIn(app)).get("/%61pi/rules")).statusCode, 200);   // a session still opens it

  // Node keeps an absolute-form target (`GET http://host/api/rules`) in req.url as sent. inject rewrites it, so use a socket.
  await app.listen({ port: 0, host: "127.0.0.1" });
  try {
    const { port } = app.server.address() as AddressInfo;
    const statusLine = await new Promise<string>((resolve, reject) => {
      const s = connect(port, "127.0.0.1", () => s.write(`GET http://127.0.0.1:${port}/api/rules HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: close\r\n\r\n`));
      let got = "";
      s.on("data", d => (got += d));
      s.on("end", () => resolve(got.split("\r\n")[0]));
      s.on("error", reject);
    });
    assert.equal(statusLine, "HTTP/1.1 401 Unauthorized");
  } finally {
    await app.close();
  }
});

test("the account comes from the verified passkey, not from the browser", async () => {
  const k = makeDeps();
  const { app } = buildApp(k.deps);
  // Another customer's passkey, added straight through the passkey store (the demo has one sign-in button only).
  const store = createPasskeys(k.deps.db, k.deps.now!);
  const theirs = softwarePasskey();
  const owner = { id: "session_of_cus_other", customer_id: "cus_other", method: "demo" as const };
  await store.registerVerify(theirs.register(await store.registerOptions(owner)), owner);

  const b = await signedIn(app);   // this browser was the demo customer
  const login = (await b.post("/api/webauthn/login/options")).json();
  const res = await b.post("/api/webauthn/login/verify", theirs.sign(login));
  assert.deepEqual([res.json().customer_id, res.json().method], ["cus_other", "passkey"]);
  assert.equal((await b.get("/api/session")).json().customer_id, "cus_other");
});

test("pages on other origins can't sign in or call customer routes", async () => {
  const { app } = buildApp(makeDeps().deps);
  const elsewhere = browser(app, "http://localhost:6666");
  assert.equal((await elsewhere.post("/api/session/demo")).json().error.code, "ORIGIN_NOT_ALLOWED");
  assert.equal((await elsewhere.post("/api/webauthn/login/options")).json().error.code, "ORIGIN_NOT_ALLOWED");
  assert.equal((await browser(app, "http://localhost:5173").post("/api/session/demo")).statusCode, 200);
});
