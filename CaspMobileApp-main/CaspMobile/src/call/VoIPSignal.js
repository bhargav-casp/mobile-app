// src/call/VoIPSignal.js
import { AppRegistry, AppState, NativeEventEmitter, NativeModules, DeviceEventEmitter } from "react-native";
import uuid from "react-native-uuid";
import { navigate } from "../navigation/NavigationService";
// import PushNotification from "react-native-push-notification";

// ── Cellular call event emitter (from native PhoneStateModule) ────────────────
const { PhoneStateModule } = NativeModules;
const phoneStateEmitter = PhoneStateModule
  ? new NativeEventEmitter(PhoneStateModule)
  : null;

let ws = null;
let reconnectTimer = null;
let retryCount = 0;
let heartbeat = null;
let lastPong = Date.now();

let activeCallId = null;
let activeCaller = null;
let isIncomingUiShown = false;

export function setupVoipSignal(userId) {
  const SIGNAL_URL = `ws://10.140.147.47:8080?user=${encodeURIComponent(userId)}`;

  if (ws && (ws.readyState === 0 || ws.readyState === 1)) {
    console.log("⚙️ Already connected or connecting...");
    return;
  }

  try {
    ws = new WebSocket(SIGNAL_URL);
  } catch (err) {
    console.error("❌ Failed to create WebSocket:", err.message);
    scheduleReconnect(userId);
    return;
  }

  ws.onopen = () => {
    console.log(`📡 Connected as ${userId}`);
    retryCount = 0;
    startHeartbeat();
  };

  ws.onmessage = (e) => {
    try {
      const data = JSON.parse(e.data);
      if (data.type === "pong") {
        lastPong = Date.now();
        return;
      }

      switch (data.event) {
        case "incoming_call":
          console.log("📞 Incoming call from:", data.from);
          activeCallId = uuid.v4();
          activeCaller = data.from;
          handleIncomingCallUI({ id: activeCallId, from: data.from, ws_url: data.ws_url });
          // Headless fallback: start headless task only if you implemented one on native side
          if (AppState.currentState !== "active") {
            AppRegistry.startHeadlessTask(String(Date.now()), "IncomingCallEvent", { number: data.from });
          }
          break;

        case "call_accepted":
          console.log(`✅ Call accepted by ${data.by}`);
          // navigate to call UI — the call may already be active
          navigate("VoiceCallScreen", { ws_url: data.ws_url, peer: data.by });
          // reset incoming UI flags
          isIncomingUiShown = false;
          activeCallId = null;
          activeCaller = null;
          break;

        case "call_rejected":
          console.log(`❌ Call rejected by ${data.by}`);
          // If incoming screen is shown, close it (navigate away)
          if (isIncomingUiShown) {
            navigate("Home"); // or whatever screen resets your UI
          }
          isIncomingUiShown = false;
          activeCallId = null;
          activeCaller = null;
          break;

        case "call_ready":
          console.log("🎯 CASP session ready — joining...");
          navigate("VoiceCallScreen", { ws_url: data.ws_url, peer: data.by || "AI" });
          isIncomingUiShown = false;
          activeCallId = null;
          activeCaller = null;
          break;

        default:
          console.log("📨 Unhandled WS event:", data);
      }
    } catch (err) {
      console.error("⚠️ Invalid signaling data:", e.data, err);
    }
  };

  ws.onerror = (err) => {
    console.warn("⚠️ WS error:", err.message || err);
  };

  ws.onclose = () => {
    console.warn("🔌 Disconnected");
    stopHeartbeat();
    scheduleReconnect(userId);
  };
}

function scheduleReconnect(userId) {
  if (reconnectTimer) return;
  const delay = Math.min(30000, 1000 * Math.pow(2, retryCount++));
  console.log(`🔁 Reconnecting in ${Math.round(delay / 1000)}s`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    setupVoipSignal(userId);
  }, delay);
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeat = setInterval(() => {
    if (!ws || ws.readyState !== 1) return;
    ws.send(JSON.stringify({ type: "ping" }));
    if (Date.now() - lastPong > 30000) {
      console.warn("⏱️ No pong — reconnecting...");
      ws.close(4000, "heartbeat-timeout");
    }
  }, 10000);
}

function stopHeartbeat() {
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
}

export function sendSignal(data) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(data));
  } else {
    console.warn("⚠️ Tried to send signal but socket not open:", data);
  }
}

/**
 * Show in-app IncomingCall screen if foreground.
 * If background, post a high-priority local notification that opens the app to IncomingCall.
 */
function handleIncomingCallUI({ id, from, ws_url }) {
  if (AppState.currentState === "active") {
    isIncomingUiShown = true;
    navigate("IncomingCallScreen", { callId: id, caller: from, ws_url });
    return;
  }

  // Background → Show notification
  // PushNotification.localNotification({
  //   channelId: "casp-call-channel",
  //   title: "Incoming Voice Call",
  //   message: `Call from ${from}`,
  //   bigText: `Incoming call from ${from}`,
  //   importance: "max",
  //   priority: "max",
  //   playSound: true,
  //   soundName: "default",
  //   invokeApp: true,
  //   userInfo: { callId: id, caller: from, ws_url },
  // });
}

// ── Cellular call listener ────────────────────────────────────────────────────
/**
 * Call this once from App.js after the app has mounted.
 * Subscribes to native cellular call events from PhoneStateModule.
 */
export function setupCellularCallListener() {
  if (!phoneStateEmitter) {
    console.warn("📵 PhoneStateModule not available — cellular call detection disabled");
    return () => { };
  }

  const onIncoming = phoneStateEmitter.addListener("CellularCallIncoming", ({ number }) => {
    console.log("📞 [Cellular] Incoming call from:", number);
    // Reuse same IncomingCallScreen, but with mode:'cellular' so it calls CASP directly
    navigate("IncomingCallScreen", { caller: number, mode: "cellular" });
  });

  const onEnded = phoneStateEmitter.addListener("CellularCallEnded", () => {
    console.log("☎️ [Cellular] Call ended");
    // Close any open CASP socket
    if (global.caspSocket && global.caspSocket.readyState === 1) {
      global.caspSocket.close();
    }
    // Notify VoiceCallScreen (foreground) to tear down and navigate back
    DeviceEventEmitter.emit("CASPCallEnded");
  });

  const onAnswered = phoneStateEmitter.addListener("CellularCallAnswered", () => {
    console.log("☎️ [Cellular] Call answered on device");
  });

  // Return cleanup function
  return () => {
    onIncoming.remove();
    onEnded.remove();
    onAnswered.remove();
  };
}

