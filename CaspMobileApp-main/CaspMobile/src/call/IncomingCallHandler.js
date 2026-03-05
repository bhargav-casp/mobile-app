// IncomingCallHandler.js
// This file exists only to satisfy the headless task registration.
// The actual CASP stream is owned by VoiceCallScreen (foreground).
import { AppRegistry } from "react-native";

console.log("✅ IncomingCallHandler registered (stub)");

// Noop headless task — we don't start a CASP stream here because:
// 1. Android kills headless tasks before WebSocket can connect
// 2. VoiceCallScreen (foreground) owns the single CASP stream
const handleIncomingCall = async (data) => {
  console.log("📞 [Headless] Incoming call event:", data?.number);
  // Nothing to do here — VoiceCallScreen handles everything
};

AppRegistry.registerHeadlessTask("IncomingCallEvent", () => handleIncomingCall);
