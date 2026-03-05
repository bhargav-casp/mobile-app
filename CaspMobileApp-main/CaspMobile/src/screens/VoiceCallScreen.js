// VoiceCallScreen.js
//
// CELLULAR MODE  (mode="cellular"):
//   - Connects CASP WebSocket from foreground (reliable)
//   - Streams mic → CASP AI
//   - AI transcript → expo-speech TTS (whisper model)
//
// CASP-MONITOR MODE (mode="casp-monitor"):
//   - Opened after "Forward to AI" — no mic, just transcript of the Twilio call
//   - Shows Disable Forwarding button
//
// VoIP MODE (legacy): WebRTC + local signaling server

import React, { useEffect, useRef, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Platform,
  PermissionsAndroid,
  Animated,
  DeviceEventEmitter,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Audio } from "expo-av";
import AudioRecord from "react-native-audio-record";
import { Buffer } from "buffer";
import { useSelector } from "react-redux";
import * as Speech from "expo-speech";
import { disableCallForwarding } from "../call/callForwarding";

global.Buffer = Buffer;

import { mediaDevices, RTCPeerConnection } from "react-native-webrtc";

const VOIP_SIGNAL_SERVER = "ws://10.146.30.47:8080";
const CASP_WS_URL = "wss://whitecel.com/test/twilio/media";

// ── µ-Law encode ──────────────────────────────────────────────────────────────
function encodePCMToULaw(pcmBuffer) {
  const BIAS = 0x84, MAX = 32635;
  const out = Buffer.alloc(pcmBuffer.length / 2);
  for (let i = 0, j = 0; i < pcmBuffer.length; i += 2, j++) {
    let sample = pcmBuffer.readInt16LE(i);
    let sign = 0;
    if (sample < 0) { sample = -sample; sign = 0x80; }
    if (sample > MAX) sample = MAX;
    sample += BIAS;
    let exp = 7;
    for (let m = 0x4000; (sample & m) === 0 && exp > 0; exp--, m >>= 1);
    out[j] = ~(sign | (exp << 4) | ((sample >> (exp + 3)) & 0x0f)) & 0xff;
  }
  return out;
}

export default function VoiceCallScreen({ route, navigation }) {
  const params = route?.params || {};
  const peer = params.remoteUser || params.peer || "AI";
  const isCellularMode = params.mode === "cellular" || !!params.ws_url;
  const isCaspMonitor = params.mode === "casp-monitor"; // forwarded call — transcript only

  const { token, resource, email } = useSelector((s) => s.admin || {});

  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState("Connecting to AI…");
  const [transcripts, setTranscripts] = useState([]);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [lastAIMessage, setLastAIMessage] = useState("");
  const speakingAnim = useRef(new Animated.Value(0)).current;

  const scrollRef = useRef(null);
  const wsRef = useRef(null);
  const heartbeatRef = useRef(null);
  const isMounted = useRef(true);
  const streamSidRef = useRef(null);
  const sigWsRef = useRef(null);
  const pcRef = useRef(null);

  // Pulsing animation when AI is speaking
  useEffect(() => {
    let loop;
    if (isSpeaking) {
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(speakingAnim, { toValue: 1, duration: 600, useNativeDriver: true }),
          Animated.timing(speakingAnim, { toValue: 0.3, duration: 600, useNativeDriver: true }),
        ])
      );
      loop.start();
    } else {
      speakingAnim.setValue(0);
    }
    return () => loop?.stop();
  }, [isSpeaking]);

  useEffect(() => {
    isMounted.current = true;
    if (isCellularMode || isCaspMonitor) {
      startCASPStream();
    } else {
      requestMicAndSetupVoIP();
    }

    // When native phone call ends, close CASP and go back.
    // Listen to both events: CASPCallEnded (emitted by VoIPSignal) and
    // CellularCallEnded (emitted directly from native PhoneStateModule).
    const handleCallEnded = () => {
      console.log("📵 Call ended — tearing down");
      teardown();
      if (isMounted.current) {
        setConnected(false);
        setIsSpeaking(false);
        setStatus("Call ended");
        setTimeout(() => {
          try { navigation?.goBack(); } catch (_) { }
        }, 1500);
      }
    };

    const sub1 = DeviceEventEmitter.addListener("CASPCallEnded", handleCallEnded);
    const sub2 = DeviceEventEmitter.addListener("CellularCallEnded", handleCallEnded);

    return () => {
      isMounted.current = false;
      sub1.remove();
      sub2.remove();
      teardown();
    };
  }, []);

  // ════════════════════════════════════════════════════════════════════════════
  // CELLULAR: CASP stream
  // ════════════════════════════════════════════════════════════════════════════
  const startCASPStream = async () => {
    if (Platform.OS === "android") {
      await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    }

    // Audio mode: shouldDuckAndroid:true means we REQUEST audio focus but
    // ALLOW the cellular call to coexist (duck = lower our volume temporarily)
    // rather than trying to grab exclusive focus which the system immediately revokes.
    // playThroughEarpieceAndroid:false = SPEAKER so mic picks up TTS audio.
    try {
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
        staysActiveInBackground: true,
        shouldDuckAndroid: true,           // coexist with call, don't fight for focus
        playThroughEarpieceAndroid: false, // speaker output, not earpiece
      });
      console.log("🔊 Audio mode: speaker, duck enabled");
    } catch (e) {
      console.warn("Audio mode setup:", e.message);
    }

    const url = params.ws_url || CASP_WS_URL;
    const headers = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    if (resource) headers["X-Resource"] = resource;

    console.log("🔌 Connecting CASP:", url);
    setStatus("Connecting to AI…");

    try {
      const ws = new WebSocket(url, null, { headers });
      wsRef.current = ws;
      global.caspSocket = ws;

      ws.onopen = () => {
        if (!isMounted.current) return;
        console.log("✅ CASP connected");

        const streamSid = `Stream_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        streamSidRef.current = streamSid;

        ws.send(JSON.stringify({
          event: "start",
          start: {
            accountSid: "AC_TEST_ACCOUNT",
            callSid: `CA_${Date.now()}`,
            streamSid,
            resource: resource || "",
            bearer: token ? `Bearer ${token}` : "",
            username: email || "",
            conf_name: "angel",
            mediaFormat: "audio/ulaw",
          },
        }));

        heartbeatRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN)
            ws.send(JSON.stringify({ event: "ping", streamSid }));
        }, 15000);

        // In monitor mode (forwarded call), the backend streams the Twilio call.
        // We only display the transcript — no mic needed.
        if (!isCaspMonitor) {
          // audioSource:1 = DEFAULT mic (no hardware AEC).
          // This is critical: with AEC disabled, the speaker TTS audio IS
          // picked up by the mic and relayed through the cellular uplink to the caller.
          startMic(ws, streamSid);
          setStatus("🎙️ Listening…");
        } else {
          setStatus("📡 Monitoring Twilio call…");
        }
        setConnected(true);

      };

      ws.onmessage = (e) => {
        if (!isMounted.current) return;
        try {
          const msg = JSON.parse(e.data);

          if (msg.event === "transcript" && msg.media?.text) {
            const text = msg.media.text;
            const role = msg.media?.role || "assistant";
            console.log(`🗣️ [${role}]:`, text);

            setTranscripts((prev) => [...prev, { role, text }].slice(-60));

            if (role === "assistant" || role === "system") {
              Speech.stop();
              setIsSpeaking(true);
              setStatus("🤖 AI speaking…");
              setLastAIMessage(text);

              // Re-apply audio mode right before speaking.
              Audio.setAudioModeAsync({
                allowsRecordingIOS: true,
                playsInSilentModeIOS: true,
                staysActiveInBackground: true,
                shouldDuckAndroid: true,
                playThroughEarpieceAndroid: false,
              }).catch(() => { });

              Speech.speak(text, {
                language: "en-US",
                rate: 0.85,
                pitch: 1.0,
                volume: 1.0,
                onStart: () => { setIsSpeaking(true); setStatus("🤖 AI speaking…"); },
                onDone: () => { setIsSpeaking(false); setStatus("🎙️ Listening…"); },
                onStopped: () => { setIsSpeaking(false); setStatus("🎙️ Listening…"); },
                onError: (err) => {
                  console.warn("⚠️ TTS error:", err);
                  setIsSpeaking(false);
                  setStatus("🎙️ Listening…");
                },
              });
            }
          }
        } catch (_) { }
      };

      ws.onerror = (err) => console.warn("⚠️ CASP error:", err.message || err);

      ws.onclose = (e) => {
        console.log("🔒 CASP closed. Code:", e?.code);
        if (!isMounted.current) return;
        Speech.stop();
        setIsSpeaking(false);
        setConnected(false);
        setStatus("Call ended");
        global.caspSocket = null;
      };
    } catch (err) {
      console.error("💥 CASP connect failed:", err.message);
      setStatus("Connection failed");
    }
  };

  const startMic = (ws, streamSid) => {
    try {
      AudioRecord.init({
        sampleRate: 8000,
        channels: 1,
        bitsPerSample: 16,
        // audioSource 1 = DEFAULT MIC (no hardware AEC/AGC/NS).
        // Without hardware AEC, the speaker output (TTS) is captured by
        // the mic and sent through the cellular uplink so the caller hears the AI.
        audioSource: 1,
        bufferSize: 4096,
      });
      AudioRecord.start();
      console.log("🎙️ Mic started (audioSource=1, no HW-AEC) → CASP");

      AudioRecord.on("data", (chunk) => {
        try {
          if (ws.readyState === WebSocket.OPEN) {
            const pcm = Buffer.from(chunk, "base64");
            const ulaw = encodePCMToULaw(pcm);
            ws.send(JSON.stringify({
              event: "media",
              streamSid,
              media: { payload: ulaw.toString("base64") },
            }));
          }
        } catch (err) {
          console.warn("⚠️ Mic send err:", err.message);
        }
      });
    } catch (err) {
      console.error("🎙️ AudioRecord init error:", err.message);
    }
  };

  const teardown = () => {
    Speech.stop();
    if (heartbeatRef.current) { clearInterval(heartbeatRef.current); heartbeatRef.current = null; }
    try { AudioRecord.stop(); } catch (_) { }
    try { wsRef.current?.close(); } catch (_) { }
    try { pcRef.current?.close(); } catch (_) { }
    try { sigWsRef.current?.close(); } catch (_) { }
    global.caspSocket = null;
    console.log("🛑 Torn down");
  };

  const handleStop = () => {
    teardown();
    setConnected(false);
    setIsSpeaking(false);
    setStatus("Call ended");
  };

  // ════════════════════════════════════════════════════════════════════════════
  // VoIP / WebRTC MODE
  // ════════════════════════════════════════════════════════════════════════════
  const requestMicAndSetupVoIP = async () => {
    if (Platform.OS === "android") {
      await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    }
    initVoIPSignaling();
  };

  const initVoIPSignaling = () => {
    try {
      const sock = new WebSocket(`${VOIP_SIGNAL_SERVER}?user=demoUser`);
      sigWsRef.current = sock;
      sock.onopen = () => console.log("✅ Signaling connected");
      sock.onmessage = async (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === "incoming_call") await startWebRTCCall(msg.from, true);
        if (msg.type === "webrtc_signal" && pcRef.current) {
          const { data } = msg;
          if (data.signal === "offer") {
            await pcRef.current.setRemoteDescription(data.sdp);
            const ans = await pcRef.current.createAnswer();
            await pcRef.current.setLocalDescription(ans);
            safeSend(JSON.stringify({ type: "webrtc_signal", to: msg.from, data: { signal: "answer", sdp: ans } }));
          } else if (data.signal === "answer") {
            await pcRef.current.setRemoteDescription(data.sdp);
          } else if (data.signal === "ice") {
            try { await pcRef.current.addIceCandidate(data.candidate); } catch (_) { }
          }
        }
      };
      sock.onerror = (e) => console.warn("⚠️ Signaling error:", e.message);
      sock.onclose = () => console.log("🔌 Signaling disconnected");
    } catch (err) {
      console.error("Signaling init failed:", err.message);
    }
  };

  const safeSend = (data) => {
    const s = sigWsRef.current;
    if (s?.readyState === WebSocket.OPEN) s.send(data);
    else s?.addEventListener("open", () => s.send(data));
  };

  const startWebRTCCall = async (target, isReceiver = false) => {
    try {
      const stream = await mediaDevices.getUserMedia({ audio: true });
      const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
      pcRef.current = pc;
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      pc.onicecandidate = (ev) => {
        if (ev.candidate)
          safeSend(JSON.stringify({ type: "webrtc_signal", to: target, data: { signal: "ice", candidate: ev.candidate } }));
      };
      if (!isReceiver) {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        safeSend(JSON.stringify({ type: "webrtc_signal", to: target, data: { signal: "offer", sdp: offer } }));
      }
      setConnected(true);
      setStatus("Talking to AI…");
    } catch (err) {
      console.error("WebRTC error:", err);
    }
  };

  // Repeat last AI message at max volume (for acoustic relay attempt)
  const handleRepeat = () => {
    if (!lastAIMessage) return;
    Speech.stop();
    Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
      staysActiveInBackground: true,
      shouldDuckAndroid: true,
      playThroughEarpieceAndroid: false,
    }).catch(() => { });
    Speech.speak(lastAIMessage, {
      language: "en-US",
      rate: 0.80,   // even slower for repeat
      pitch: 1.0,
      volume: 1.0,
    });
  };

  // ════════════════════════════════════════════════════════════════════════════
  // UI
  // ════════════════════════════════════════════════════════════════════════════
  const speakingOpacity = speakingAnim;

  return (
    <View style={s.container}>
      {/* Header */}
      <View style={s.header}>
        <Text style={s.title}>
          {isCaspMonitor ? "CASP AI Call Monitor" : "AI Whisper Assistant"}
        </Text>
        <Text style={s.subtitle}>{connected ? status : "Connecting…"}</Text>
      </View>

      {/* Monitor mode: info banner + disable forwarding button */}
      {isCaspMonitor && (
        <View style={s.monitorBanner}>
          <Ionicons name="hardware-chip" size={20} color="#60a5fa" />
          <View style={{ flex: 1 }}>
            <Text style={s.monitorTitle}>AI is handling this call via Twilio</Text>
            <Text style={s.monitorSub}>The caller is talking to CASP AI directly. Transcript below.</Text>
          </View>
          <TouchableOpacity onPress={disableCallForwarding} style={s.disableBtn}>
            <Ionicons name="close-circle-outline" size={14} color="#f87171" />
            <Text style={s.disableBtnText}>Disable</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Last AI message — big, easy to read and relay */}
      {lastAIMessage ? (
        <View style={[s.lastMsgCard, isSpeaking && s.lastMsgCardActive]}>
          <View style={s.lastMsgHeader}>
            <Animated.View style={{ opacity: isSpeaking ? speakingOpacity : 1 }}>
              <Ionicons
                name={isSpeaking ? "volume-high" : "chatbubble-ellipses"}
                size={18}
                color={isSpeaking ? "#4ade80" : "#555"}
              />
            </Animated.View>
            <Text style={s.lastMsgLabel}>{isSpeaking ? "AI SPEAKING" : "LAST AI MESSAGE"}</Text>
          </View>
          <Text style={s.lastMsgText}>{lastAIMessage}</Text>
          {!isSpeaking && (
            <TouchableOpacity onPress={handleRepeat} style={s.repeatBtn} activeOpacity={0.7}>
              <Ionicons name="refresh" size={14} color="#4ade80" />
              <Text style={s.repeatLabel}>Repeat aloud</Text>
            </TouchableOpacity>
          )}
        </View>
      ) : (
        <View style={s.waitingCard}>
          <Ionicons name="mic-outline" size={36} color="#333" />
          <Text style={s.waitingText}>
            {connected ? "Speak now — AI is listening" : "Connecting to AI…"}
          </Text>
        </View>
      )}

      {/* Transcript history (collapsed scroll) */}
      {transcripts.length > 0 && (
        <View style={s.historyWrapper}>
          <Text style={s.historyLabel}>CONVERSATION HISTORY</Text>
          <ScrollView
            ref={scrollRef}
            style={s.historyBox}
            contentContainerStyle={{ paddingBottom: 4 }}
            onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
          >
            {transcripts.map((t, i) => (
              <Text key={i} style={[s.historyLine, t.role !== "user" && s.historyAILine]}>
                {t.role === "user" ? "You: " : "AI: "}{t.text}
              </Text>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Stop button */}
      <View style={s.footer}>
        <TouchableOpacity onPress={handleStop} style={s.stopBtn} activeOpacity={0.8}>
          <Ionicons name="stop-circle" size={46} color="#fff" />
          <Text style={s.stopLabel}>End Session</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#050508", padding: 16 },

  header: { alignItems: "center", marginTop: 20, marginBottom: 16 },
  title: { color: "#fff", fontSize: 20, fontWeight: "700" },
  subtitle: { color: "#4ade80", fontSize: 13, marginTop: 4 },

  // Last AI message card
  lastMsgCard: {
    backgroundColor: "#0a1a0a", borderWidth: 1, borderColor: "#1a3a1a",
    borderRadius: 18, padding: 20, marginBottom: 14,
  },
  lastMsgCardActive: { borderColor: "#16a34a", backgroundColor: "#0a200a" },
  lastMsgHeader: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12 },
  lastMsgLabel: { color: "#555", fontSize: 11, fontWeight: "700", letterSpacing: 1.5 },
  lastMsgText: { color: "#fff", fontSize: 20, lineHeight: 30, fontWeight: "400" },
  repeatBtn: {
    flexDirection: "row", alignItems: "center", gap: 6,
    marginTop: 16, alignSelf: "flex-end",
    backgroundColor: "#0f2a0f", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
  },
  repeatLabel: { color: "#4ade80", fontSize: 13 },

  // Waiting state
  waitingCard: {
    backgroundColor: "#0d0d10", borderWidth: 1, borderColor: "#1a1a2a",
    borderRadius: 18, padding: 40, alignItems: "center", gap: 14, marginBottom: 14,
  },
  waitingText: { color: "#444", fontSize: 15, textAlign: "center" },

  // History
  historyWrapper: { flex: 1, marginBottom: 10 },
  historyLabel: { color: "#2a2a2a", fontSize: 10, fontWeight: "700", letterSpacing: 1.5, marginBottom: 6 },
  historyBox: { flex: 1, backgroundColor: "#0a0a0a", borderRadius: 12, padding: 12 },
  historyLine: { color: "#555", fontSize: 13, lineHeight: 20, marginBottom: 4 },
  historyAILine: { color: "#2d5a2d" },

  // Monitor mode banner
  monitorBanner: {
    flexDirection: "row", alignItems: "center", gap: 12,
    backgroundColor: "#0c1526", borderWidth: 1, borderColor: "#1e3a5f",
    borderRadius: 14, padding: 14, marginBottom: 12,
  },
  monitorTitle: { color: "#93c5fd", fontSize: 14, fontWeight: "600" },
  monitorSub: { color: "#3b5a8a", fontSize: 12, marginTop: 2 },
  disableBtn: {
    flexDirection: "row", alignItems: "center", gap: 4,
    backgroundColor: "#2d0f0f", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10,
  },
  disableBtnText: { color: "#f87171", fontSize: 12 },

  // Footer
  footer: { alignItems: "center", paddingBottom: 28 },
  stopBtn: {
    alignItems: "center", backgroundColor: "#7f1d1d",
    borderRadius: 50, width: 90, height: 90, justifyContent: "center",
    shadowColor: "#ef4444", shadowOpacity: 0.4, shadowRadius: 16, elevation: 8,
  },
  stopLabel: { color: "#fff", fontSize: 11, marginTop: 2 },
});

