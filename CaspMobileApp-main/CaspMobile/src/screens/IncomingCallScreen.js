// src/screens/IncomingCallScreen.js
import React, { useState, useEffect, useRef } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  BackHandler,
  Alert,
  Animated,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { sendSignal } from "../call/VoIPSignal";
import { enableCallForwarding, formatTwilioNumber } from "../call/callForwarding";
import { useSelector } from "react-redux";

export default function IncomingCallScreen({ route, navigation }) {
  const { caller, callId, mode = "voip" } = route.params || {};
  const { resource, email } = useSelector((state) => state.admin);
  const isCellular = mode === "cellular";

  const [connecting, setConnecting] = useState(false);
  const [forwarding, setForwarding] = useState(false);
  const [forwardDone, setForwardDone] = useState(false);
  const timeoutRef = useRef(null);
  const isMounted = useRef(true);

  // Pulsing ring animation
  const ringAnim = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(ringAnim, { toValue: 1.15, duration: 700, useNativeDriver: true }),
        Animated.timing(ringAnim, { toValue: 1, duration: 700, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, []);

  useEffect(() => {
    isMounted.current = true;
    const backHandler = BackHandler.addEventListener("hardwareBackPress", () => true);
    return () => {
      isMounted.current = false;
      clearTimeout(timeoutRef.current);
      backHandler.remove();
    };
  }, []);

  // ── Forward to AI ──────────────────────────────────────────────────────────
  async function handleForwardToAI() {
    if (forwarding) return;
    setForwarding(true);

    Alert.alert(
      "Forward to CASP AI?",
      `This will:\n1. Enable call forwarding to CASP AI (${formatTwilioNumber()})\n2. Reject this call\n3. Ask the caller to call back — the AI will answer directly\n\nYou can disable forwarding anytime with the button in the session screen.`,
      [
        {
          text: "Cancel",
          style: "cancel",
          onPress: () => setForwarding(false),
        },
        {
          text: "Forward",
          style: "default",
          onPress: async () => {
            const ok = await enableCallForwarding();
            if (!ok) { setForwarding(false); return; }

            setForwardDone(true);

            // Reject the current call so the caller sees a busy/missed — they call back
            // and get routed to Twilio/CASP via the forwarding we just enabled
            timeoutRef.current = setTimeout(() => {
              if (!isMounted.current) return;
              handleReject(true);
            }, 2500);
          },
        },
      ]
    );
  }

  // ── Accept (existing flow) ─────────────────────────────────────────────────
  async function handleAccept() {
    if (connecting) return;
    setConnecting(true);
    console.log(`✅ Accepting call from: ${caller} (mode=${mode})`);
    if (isCellular) {
      handleCellularAccept();
    } else {
      handleVoIPAccept();
    }
  }

  function handleCellularAccept() {
    try {
      if (!isMounted.current) return;
      navigation.replace("VoiceCallScreen", { peer: caller, mode: "cellular" });
    } catch (err) {
      console.error("💥 Navigation error:", err.message);
      if (!isMounted.current) return;
      setConnecting(false);
      Alert.alert("Error", "Could not open AI session. Please try again.");
    }
  }

  function handleVoIPAccept() {
    sendSignal({ type: "accept_call", from: caller, callId });
    timeoutRef.current = setTimeout(() => {
      if (!isMounted.current) return;
      console.warn("⏱️ Accept timed out");
      setConnecting(false);
      try { sendSignal({ type: "reject_call", from: caller, callId, reason: "accept-timeout" }); } catch (_) { }
      Alert.alert("No response", "Caller did not respond. Try again later.");
      navigation.goBack();
    }, 20000);
  }

  // ── Reject ─────────────────────────────────────────────────────────────────
  function handleReject(silent = false) {
    if (connecting && !silent) return;
    console.log("❌ Rejected call from:", caller);
    if (mode === "voip") {
      sendSignal({ type: "reject_call", from: caller, callId });
    }
    navigation.goBack();
  }

  // ── UI ─────────────────────────────────────────────────────────────────────
  return (
    <View style={s.container}>

      {/* Pulsing avatar */}
      <Animated.View style={[s.avatarRing, { transform: [{ scale: ringAnim }] }]}>
        <View style={s.avatar}>
          <Ionicons
            name={isCellular ? "phone-portrait" : "call"}
            size={44}
            color="#fff"
          />
        </View>
      </Animated.View>

      <Text style={s.callerText}>{caller || "Unknown Caller"}</Text>
      <Text style={s.subtitle}>
        {isCellular ? "Incoming cellular call" : "Incoming VoIP call"}
      </Text>

      {/* Forward done notice */}
      {forwardDone && (
        <View style={s.noticeBanner}>
          <Ionicons name="checkmark-circle" size={18} color="#4ade80" />
          <Text style={s.noticeText}>Forwarding enabled — ask caller to call back</Text>
        </View>
      )}

      {/* Loading state */}
      {connecting ? (
        <>
          <ActivityIndicator size="large" color="#fff" style={{ marginTop: 32 }} />
          <Text style={s.connectingText}>Connecting to AI…</Text>
        </>
      ) : (
        <>
          {/* Main action buttons */}
          <View style={s.buttonRow}>
            {/* Reject */}
            <View style={s.btnCol}>
              <TouchableOpacity
                onPress={() => handleReject(false)}
                style={[s.btn, s.rejectBtn]}
                activeOpacity={0.8}
              >
                <Ionicons name="close" size={38} color="#fff" />
              </TouchableOpacity>
              <Text style={s.btnLabel}>Decline</Text>
            </View>

            {/* Accept */}
            <View style={s.btnCol}>
              <TouchableOpacity
                onPress={handleAccept}
                style={[s.btn, s.acceptBtn]}
                activeOpacity={0.8}
              >
                <Ionicons name="call" size={38} color="#fff" />
              </TouchableOpacity>
              <Text style={s.btnLabel}>Accept</Text>
            </View>
          </View>

          {/* Forward to AI — cellular only */}
          {isCellular && (
            <TouchableOpacity
              onPress={handleForwardToAI}
              style={[s.forwardBtn, forwarding && s.forwardBtnActive]}
              activeOpacity={0.8}
              disabled={forwarding}
            >
              {forwarding ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <>
                  <Ionicons name="hardware-chip-outline" size={20} color="#fff" />
                  <Text style={s.forwardBtnText}>Forward to CASP AI</Text>
                </>
              )}
            </TouchableOpacity>
          )}

          {isCellular && (
            <Text style={s.forwardHint}>
              Let the AI answer for you — it will speak directly to the caller
            </Text>
          )}
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  container: {
    flex: 1, backgroundColor: "#050508",
    justifyContent: "center", alignItems: "center", padding: 24,
  },

  avatarRing: {
    width: 120, height: 120, borderRadius: 60,
    backgroundColor: "rgba(74,222,128,0.15)",
    justifyContent: "center", alignItems: "center", marginBottom: 20,
  },
  avatar: {
    width: 88, height: 88, borderRadius: 44,
    backgroundColor: "#16a34a",
    justifyContent: "center", alignItems: "center",
  },

  callerText: { color: "#fff", fontSize: 30, fontWeight: "700" },
  subtitle: { color: "#555", fontSize: 15, marginTop: 6, marginBottom: 8 },

  noticeBanner: {
    flexDirection: "row", alignItems: "center", gap: 8,
    backgroundColor: "#052e16", borderRadius: 12,
    paddingHorizontal: 16, paddingVertical: 10, marginTop: 12,
  },
  noticeText: { color: "#4ade80", fontSize: 13 },

  connectingText: { color: "#888", marginTop: 14, fontSize: 15 },

  buttonRow: { flexDirection: "row", gap: 56, marginTop: 48 },
  btnCol: { alignItems: "center", gap: 8 },
  btn: {
    width: 76, height: 76, borderRadius: 38,
    justifyContent: "center", alignItems: "center",
    shadowOpacity: 0.4, shadowRadius: 12, elevation: 8,
  },
  acceptBtn: { backgroundColor: "#16a34a", shadowColor: "#16a34a" },
  rejectBtn: { backgroundColor: "#dc2626", shadowColor: "#dc2626" },
  btnLabel: { color: "#666", fontSize: 12 },

  forwardBtn: {
    flexDirection: "row", alignItems: "center", gap: 10,
    marginTop: 40, backgroundColor: "#1d4ed8",
    borderRadius: 30, paddingHorizontal: 28, paddingVertical: 16,
    shadowColor: "#2563eb", shadowOpacity: 0.5, shadowRadius: 16, elevation: 8,
  },
  forwardBtnActive: { backgroundColor: "#1e40af", opacity: 0.8 },
  forwardBtnText: { color: "#fff", fontSize: 16, fontWeight: "600" },
  forwardHint: { color: "#333", fontSize: 12, marginTop: 14, textAlign: "center" },
});
