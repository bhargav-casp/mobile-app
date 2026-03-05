import React, { useEffect, useMemo, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
  StyleSheet,
} from "react-native";
import { Feather, MaterialIcons } from "@expo/vector-icons";
import * as WebBrowser from "expo-web-browser";
import * as Linking from "expo-linking";
import { useSelector } from "react-redux";
import http from "../services/http";
import { integrationComponents } from "../utils/integrationComponent";
import { generateHash } from "../utils/generateHash";

WebBrowser.maybeCompleteAuthSession();

export default function IntegrationsScreen() {
  const { token, resource, email } = useSelector((state) => state.admin);

  const [statusMap, setStatusMap] = useState({});
  const [loadingType, setLoadingType] = useState(null);

  const hash = useMemo(() => generateHash(), []);
  const redirectUri = Linking.createURL("redirect");

  const items = useMemo(
    () => integrationComponents(hash, resource, email),
    [hash, resource, email]
  );

  useEffect(() => {
    if (token) refreshIntegrations();
  }, [token]);

  useEffect(() => {
    const sub = Linking.addEventListener("url", (event) => {
      const data = Linking.parse(event.url);
      if (data?.path === "redirect") refreshIntegrations();
    });
    return () => sub.remove();
  }, []);

  async function refreshIntegrations() {
    try {
      const { data } = await http.get(`/test/${resource}/integrations`);
      const mapped = {};
      Object.keys(data || {}).forEach((k) => {
        mapped[k] = data[k] === 1;
      });
      setStatusMap(mapped);
    } catch (e) {
      console.log("Integration fetch failed:", e?.message);
    }
  }

  async function pollOAuth(hash, timeoutMs = 120000, intervalMs = 2000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const { data } = await http.post("/test/hash/users_cloud/token", {
          username: hash,
          resource: "hash",
        });
        if (data?.access_token) return true;
      } catch (_) {}
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    return false;
  }

  async function handleConfigure(type) {
    const selected = items.find((i) => i.type === type);
    if (!selected) return;

    try {
      setLoadingType(type);

      const authUrl = `${selected.openPopupUrl}&redirect_uri=${encodeURIComponent(
        redirectUri
      )}`;

      // Keep session alive, wait for redirect to app
      const result = await WebBrowser.openAuthSessionAsync(authUrl, redirectUri);

      if (result.type === "success") {
        const ok = await pollOAuth(hash);
        if (ok) {
          await refreshIntegrations();
          Alert.alert("✅ Success", `${selected.title} connected successfully.`);
        } else {
          Alert.alert(
            "⚠️ Timeout",
            `Could not verify ${selected.title} connection.`
          );
        }
      } else if (result.type === "cancel") {
        Alert.alert("Cancelled", "Authentication was cancelled.");
      } else {
        Alert.alert("Error", "Something went wrong during authorization.");
      }
    } catch (e) {
      Alert.alert("Error", e?.message || `Failed to connect ${selected?.title}`);
    } finally {
      setLoadingType(null);
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Integrations</Text>
      <Text style={styles.subtitle}>
        Connect apps securely — all tokens stored and validated on your server.
      </Text>

      <ScrollView showsVerticalScrollIndicator={false}>
        {items.map((item) => {
          const connected = !!statusMap[item.type];
          const busy = loadingType === item.type;
          const iconName =
            item.type === "GoogleGmail"
              ? "mail"
              : item.type === "GoogleDrive"
              ? "cloud"
              : item.type === "AzureOutlook"
              ? "inbox"
              : "users";

          return (
            <View key={item.type} style={styles.card}>
              <View style={styles.cardLeft}>
                <Feather name={iconName} size={20} color="#fff" />
                <Text style={styles.cardTitle}>{item.title}</Text>
              </View>

              <TouchableOpacity
                style={styles.configureButton}
                onPress={() => handleConfigure(item.type)}
                disabled={busy}
              >
                {busy ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <>
                    <Text
                      style={[
                        styles.configureText,
                        connected && { color: "#22c55e" },
                      ]}
                    >
                      {connected ? "Connected" : "Configure"}
                    </Text>
                    <MaterialIcons
                      name="keyboard-arrow-right"
                      size={18}
                      color="#fff"
                    />
                  </>
                )}
              </TouchableOpacity>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "black", padding: 20, paddingTop: 40 },
  title: { color: "white", fontSize: 22, fontWeight: "bold" },
  subtitle: { color: "#9ca3af", fontSize: 13, marginBottom: 20 },
  card: {
    backgroundColor: "#111",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 10,
    marginBottom: 12,
  },
  cardLeft: { flexDirection: "row", alignItems: "center" },
  cardTitle: { color: "white", fontSize: 16, marginLeft: 12 },
  configureButton: { flexDirection: "row", alignItems: "center" },
  configureText: { color: "#9ca3af", marginRight: 4, fontWeight: "500" },
});
