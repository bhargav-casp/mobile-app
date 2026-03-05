// src/call/callForwarding.js
//
// Utility to enable/disable cellular call forwarding to the CASP Twilio number
// using standard GSMA USSD codes supported by all carriers.
//
// ⚠️  Set CASP_TWILIO_NUMBER to your Twilio phone number before using.
//     Format: E.164 without leading +  (e.g. "12025551234" for +1 202 555 1234)

import { Linking, Alert } from "react-native";

// ── CONFIGURE THIS ────────────────────────────────────────────────────────────
export const CASP_TWILIO_NUMBER = "YOUR_TWILIO_NUMBER"; // e.g. "12025551234"
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Enable unconditional call forwarding to the CASP Twilio number.
 * Opens the phone dialer pre-filled with **21*+<number>#
 * User taps the green dial button (one tap) — no special permissions needed.
 */
export async function enableCallForwarding() {
    if (!CASP_TWILIO_NUMBER || CASP_TWILIO_NUMBER === "YOUR_TWILIO_NUMBER") {
        Alert.alert(
            "Not Configured",
            "Please set CASP_TWILIO_NUMBER in src/call/callForwarding.js with your Twilio phone number."
        );
        return false;
    }

    // USSD for unconditional call forwarding: **21*+<number>#
    // Encoded for tel: URI: **21* → **21*, + → %2B, # → %23
    const ussd = `**21*%2B${CASP_TWILIO_NUMBER}%23`;
    const url = `tel:${ussd}`;

    const supported = await Linking.canOpenURL(url);
    if (!supported) {
        Alert.alert("Error", "Your device does not support dialing. Please set call forwarding manually in your Phone settings.");
        return false;
    }

    await Linking.openURL(url);
    return true;
}

/**
 * Disable unconditional call forwarding.
 * Opens dialer with ##21#
 */
export async function disableCallForwarding() {
    const url = "tel:%23%2321%23"; // ##21#
    const supported = await Linking.canOpenURL(url);
    if (supported) {
        await Linking.openURL(url);
    } else {
        Alert.alert("Error", "Your device does not support dialing. Please disable call forwarding manually in your Phone settings.");
    }
}

/**
 * Human-readable Twilio number for display (e.g. "+1 202 555 1234")
 */
export function formatTwilioNumber() {
    if (!CASP_TWILIO_NUMBER || CASP_TWILIO_NUMBER === "YOUR_TWILIO_NUMBER") return "Not configured";
    return `+${CASP_TWILIO_NUMBER}`;
}
