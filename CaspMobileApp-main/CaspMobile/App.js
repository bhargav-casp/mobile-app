import React, { useEffect, useRef } from "react";
import { PermissionsAndroid, Platform, Alert } from "react-native";
import { Provider, useSelector } from "react-redux";
import { PersistGate } from "redux-persist/integration/react";
import { store, persistor } from "./src/store";
// Expose Redux store globally so headless background tasks (IncomingCallHandler)
// can read auth state (token / resource) without a React context.
global.__reduxStore = store;

import RootNavigator from "./src/navigation/RootNavigator";
import Toast from "react-native-toast-message";
import { setupVoipSignal, setupCellularCallListener } from "./src/call/VoIPSignal";

export default function App() {
  return (
    <Provider store={store}>
      <PersistGate loading={null} persistor={persistor}>
        <AppContent />
      </PersistGate>
    </Provider>
  );
}

function AppContent() {
  const user = useSelector((state) => state?.admin || null);

  useEffect(() => {
    const initialize = async () => {
      try {
        // =====================================
        // 🔐 REQUEST ANDROID PERMISSIONS
        // =====================================
        if (Platform.OS === "android") {
          const permissions = [
            PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
            PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
            // Cellular call detection
            PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE,
            PermissionsAndroid.PERMISSIONS.READ_CALL_LOG,
          ];

          const granted = await PermissionsAndroid.requestMultiple(permissions);

          if (granted[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] !== PermissionsAndroid.RESULTS.GRANTED) {
            Alert.alert("Microphone Required", "Allow microphone access to make and receive calls.");
          }

          if (granted[PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE] !== PermissionsAndroid.RESULTS.GRANTED) {
            Alert.alert(
              "Phone Permission Required",
              "Allow phone state access so CASP AI can detect incoming calls."
            );
          }
        }

        // =====================================
        // 🌐 SETUP VOIP SIGNALING DIRECTLY
        // (CallKeep removed)
        // =====================================
        const userId = user?.id || "guest-" + Date.now();
        console.log("🔗 Connecting VoIP signaling as:", userId);
        setupVoipSignal(userId);

        // 📱 Subscribe to native cellular call events
        const cleanupCellular = setupCellularCallListener();
        return cleanupCellular; // will be passed to useEffect cleanup

      } catch (err) {
        console.warn("⚠️ Initialization failed:", err);
      }
    };

    const timer = setTimeout(initialize, 800);
    return () => clearTimeout(timer);
  }, [user]);

  return (
    <>
      <RootNavigator />
      <Toast />
    </>
  );
}






