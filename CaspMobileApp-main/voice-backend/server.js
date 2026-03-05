import express from "express";
import { WebSocketServer } from "ws";
import fetch from "node-fetch";

const app = express();
app.use(express.json());

const PORT_HTTP = 3000;
const PORT_WS = 8080;

const wss = new WebSocketServer({ port: PORT_WS });
const clients = new Map();

// -------------------------------
// 🔗 WebSocket Signaling
// -------------------------------
wss.on("connection", (ws, req) => {
  const params = new URLSearchParams(req.url.split("?")[1] || "");
  const user = params.get("user");

  if (!user) {
    ws.close(1008, "user required");
    return;
  }

  ws.user = user;
  ws.lastSeen = Date.now();
  clients.set(user, ws);
  console.log(`📡 ${user} connected`);

  ws.on("message", async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      console.log(`💬 Invalid message from ${user}:`, raw.toString());
      return;
    }

    ws.lastSeen = Date.now();

    // --- Heartbeat ---
    if (msg.type === "ping") {
      ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
      return;
    }

    // --- Accept Call ---
    if (msg.type === "accept_call") {
      const caller = clients.get(msg.from);
      if (caller) {
        console.log(`✅ ${user} accepted call from ${msg.from}`);

        try {
          // Start CASP session
          const caspResponse = await fetch("https://whitecel.com/test/twilio/session/start", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              from: msg.from,
              to: user,
              mediaFormat: { encoding: "audio/L16", sampleRate: 8000, channels: 1 },
            }),
          });

          if (!caspResponse.ok) {
            const errTxt = await caspResponse.text();
            console.error("❌ CASP start failed:", errTxt);
            ws.send(JSON.stringify({ event: "error", message: "CASP session failed" }));
            return;
          }

          const caspData = await caspResponse.json();
          const wsUrl = caspData.ws_url || "wss://whitecel.com/test/twilio/media";

          // ✅ Notify both sides with the same ws_url
          caller.send(JSON.stringify({
            event: "call_ready",
            ws_url: wsUrl,
            by: user,
          }));

          ws.send(JSON.stringify({
            event: "call_ready",
            ws_url: wsUrl,
            by: msg.from,
          }));

          console.log(`🎯 CASP session ready between ${msg.from} ↔ ${user}`);
        } catch (err) {
          console.error("💥 CASP session error:", err);
          ws.send(JSON.stringify({ event: "error", message: "CASP session start failed" }));
        }
      }
      return;
    }

    // --- Reject Call ---
    if (msg.type === "reject_call") {
      const caller = clients.get(msg.from);
      if (caller) {
        console.log(`❌ ${user} rejected call from ${msg.from}`);
        caller.send(JSON.stringify({ event: "call_rejected", by: user }));
      }
      return;
    }

    console.log(`💬 Message from ${user}:`, msg);
  });

  ws.on("close", () => {
    console.log(`🔌 ${user} disconnected`);
    clients.delete(user);
  });
});

// -------------------------------
// 🧹 Clean up stale sockets
// -------------------------------
setInterval(() => {
  const now = Date.now();
  for (const [user, ws] of clients.entries()) {
    if (now - ws.lastSeen > 60000) {
      console.log(`💀 Removing stale connection: ${user}`);
      ws.terminate();
      clients.delete(user);
    }
  }
}, 15000);

// -------------------------------
// 📞 HTTP endpoint to trigger a call
// -------------------------------
app.post("/call", async (req, res) => {
  const { from, to } = req.body;

  const receiver = clients.get(to);
  if (!receiver) {
    console.log(`⚠️ ${to} not connected`);
    return res.status(404).json({ error: "Receiver not online" });
  }

  console.log(`📞 ${from} is calling ${to}`);
  receiver.send(JSON.stringify({ event: "incoming_call", from }));

  res.json({ message: "Call initiated" });
});

app.listen(PORT_HTTP, "0.0.0.0", () => {
  console.log(`🚀 HTTP API running at http://0.0.0.0:${PORT_HTTP}`);
  console.log(`🔊 WebSocket signaling at ws://0.0.0.0:${PORT_WS}`);
});

