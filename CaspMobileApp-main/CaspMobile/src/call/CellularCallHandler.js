/**
 * CellularCallHandler.js
 *
 * Registered as the "CellularCallEvent" HeadlessJS task.
 * Fires when the device detects a cellular call while the app is in the background.
 *
 * Responsibility:
 *   - Inform the CASP backend that a call has arrived (session start).
 *   - The actual audio streaming only begins after the user taps Accept
 *     in IncomingCallScreen (which navigates to VoiceCallScreen with a ws_url).
 */

import { AppRegistry } from "react-native";
import { Buffer } from "buffer";
global.Buffer = Buffer;

const CASP_SESSION_URL = "https://whitecel.com/test/twilio/session/start";

const handleCellularCall = async (taskData) => {
    const number = taskData?.number || "Unknown";
    const event = taskData?.event || "incoming";

    console.log(`☎️ [CellularCallHandler] event="${event}" from="${number}"`);

    if (event !== "incoming") return;

    // Kick off a CASP session so the backend is ready if the user accepts
    try {
        const res = await fetch(CASP_SESSION_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                from: number,
                to: "device",
                mediaFormat: { encoding: "audio/L16", sampleRate: 8000, channels: 1 },
            }),
        });

        if (res.ok) {
            const data = await res.json();
            console.log("🎯 [CellularCallHandler] CASP session pre-created:", data?.ws_url);
        } else {
            console.warn("⚠️ [CellularCallHandler] CASP session start failed:", res.status);
        }
    } catch (err) {
        // Non-fatal — the user can still accept the call; session start retries on accept
        console.warn("⚠️ [CellularCallHandler] session start error:", err.message);
    }
};

export default handleCellularCall;
