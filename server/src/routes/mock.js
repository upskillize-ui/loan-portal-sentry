import express from "express";
import crypto from "node:crypto";
import * as Sentry from "@sentry/node";

// Stand-ins for third-party systems (credit bureau, bank, payment gateway,
// KYC provider). They run in this process but are called over HTTP, so they
// appear in traces the way a real external service would. No real money or
// real identity data is involved anywhere.
export const mock = express.Router();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mock.use(express.json());
mock.use((req, _res, next) => {
  Sentry.setTag("service", `mock:${req.path.split("/")[1]}`);
  next();
});

// The bureau is slow: a full credit report takes about 12 seconds.
mock.get("/bureau/score", async (req, res) => {
  await sleep(12000);
  const pan = String(req.query.pan || "");
  const score = 600 + (pan.split("").reduce((s, ch) => s + ch.charCodeAt(0), 0) % 250);
  res.json({ score, bureau: "DemoBureau" });
});

// IMPS transfers are capped per transaction. Larger amounts must go by
// NEFT or RTGS, which this bank API exposes on a different endpoint.
const IMPS_LIMIT = 500000;
mock.post("/bank/imps-transfer", async (req, res) => {
  await sleep(180);
  const amount = Number(req.body?.amount);
  if (amount > IMPS_LIMIT) {
    return res.status(422).json({ error: "LIMIT_EXCEEDED", message: `IMPS limit is ₹${IMPS_LIMIT.toLocaleString("en-IN")} per transaction`, limit: IMPS_LIMIT, requested: amount });
  }
  res.json({ utr: "UTR" + crypto.randomBytes(6).toString("hex").toUpperCase(), amount });
});

mock.post("/gateway/charge", async (_req, res) => {
  await sleep(250);
  res.json({ ref: "pay_" + crypto.randomBytes(7).toString("hex"), status: "captured" });
});

mock.post("/kyc/verify", async (_req, res) => {
  await sleep(90);
  res.json({ status: "VERIFIED", holder: { name: "Asha Verma" } });
});
