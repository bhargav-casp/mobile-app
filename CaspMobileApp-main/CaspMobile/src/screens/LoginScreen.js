import React, { useState, useEffect } from "react";
import { encode as Base64Encode } from "base-64";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  ScrollView,
  Linking,
} from "react-native";
import Toast from "react-native-toast-message";
import { useDispatch } from "react-redux";
import { setCredentials } from "../store/slices/adminSlice";
import http from "../services/http";
import InAppBrowser from "react-native-inappbrowser-reborn";
import * as QueryString from "query-string";
import { FontAwesome } from "@expo/vector-icons";
import "react-native-get-random-values";
import { v4 as uuidv4 } from "uuid";

// Deep link redirect URI – must match what's registered in app.json / AndroidManifest
const REDIRECT_URI = "caspmobile://oauth/callback";

// Generate a random 16-char hex hash for OAuth
const generateHash = () => uuidv4().replace(/-/g, "").slice(0, 16);

export default function LoginScreen() {
  const dispatch = useDispatch();

  // ── State ──────────────────────────────────────────────────────────────────
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [loadingMicrosoft, setLoadingMicrosoft] = useState(false);
  const [loadingSlack, setLoadingSlack] = useState(false);

  // ── Deep-link listener for OAuth callback ─────────────────────────────────
  useEffect(() => {
    let lastHash = null; // captured per-OAuth call; see openOAuth()

    const handleDeepLink = async (event) => {
      const url = event.url;
      if (!url || !url.startsWith(REDIRECT_URI)) return;

      try {
        if (InAppBrowser.close) await InAppBrowser.close();

        const parsed = QueryString.parseUrl(url);
        const returnedHash = parsed.query.uid_hash || lastHash;

        if (!returnedHash) {
          Toast.show({ type: "error", text1: "Invalid redirect link" });
          return;
        }

        // Exchange hash for access token (matches web app exchangeHashForToken)
        const res = await http.post(
          "/test/hash/users_cloud/token",
          { username: returnedHash, resource: "hash" }
        );

        if (res.data?.access_token) {
          dispatch(
            setCredentials({
              token: res.data.access_token,
              email: res.data.email || "",
              resource: res.data.resource || "hash",
            })
          );
          Toast.show({ type: "success", text1: "Social login successful" });
        } else {
          Toast.show({
            type: "error",
            text1: "Login failed",
            text2: "No token received",
          });
        }
      } catch (err) {
        Toast.show({
          type: "error",
          text1: "Token exchange failed",
          text2: err.message,
        });
      }
    };

    const sub = Linking.addEventListener("url", handleDeepLink);
    return () => sub.remove();
  }, [dispatch]);

  // ── Manual username/password login ────────────────────────────────────────
  // Matches casp-app/src/features/auth/authService.ts → login()
  //   • resource  = username (email)
  //   • password  = Base64-encoded
  //   • body      = application/x-www-form-urlencoded
  //   • endpoint  = /test/{resource}/users/token
  const handleLogin = async () => {
    if (!username.trim() || !password.trim()) {
      Toast.show({
        type: "error",
        text1: "Please enter username and password",
      });
      return;
    }

    setLoading(true);
    try {
      // Derive resource from username – mirrors web app logic
      const resource = username.trim();

      // Base64-encode the password (matches web: btoa(password))
      // Use the 'base-64' package instead of btoa() for RN compatibility
      const encodedPassword = Base64Encode(password);

      // Build URL-encoded form body
      const params = new URLSearchParams();
      params.append("username", resource);
      params.append("password", encodedPassword);

      const { data } = await http.post(
        `/test/${encodeURIComponent(resource)}/users/token`,
        params.toString(),
        { headers: { "Content-Type": "application/x-www-form-urlencoded" } }
      );

      if (data?.access_token) {
        dispatch(
          setCredentials({
            token: data.access_token,
            email: resource,
            resource,
          })
        );
        Toast.show({ type: "success", text1: "Login successful" });
      } else {
        throw new Error("Invalid response – no access token");
      }
    } catch (err) {
      console.error("Login error:", err);
      Toast.show({
        type: "error",
        text1: "Login failed",
        text2:
          err.response?.data?.detail ||
          err.response?.data?.message ||
          "Unauthorized – check username/password.",
      });
    } finally {
      setLoading(false);
    }
  };

  // ── OAuth (Google, Microsoft, Slack) ──────────────────────────────────────
  // Matches casp-app/src/features/auth/authService.ts → oauthLogin()
  const openOAuth = async (provider) => {
    const loaderMap = {
      google: { get: loadingGoogle, set: setLoadingGoogle },
      microsoft: { get: loadingMicrosoft, set: setLoadingMicrosoft },
      slack: { get: loadingSlack, set: setLoadingSlack },
    };

    const { get: isLoading, set: setLoader } = loaderMap[provider];
    if (isLoading) return;

    const hash = generateHash();

    const scopes =
      provider === "microsoft" ? "openid,profile" : "email,profile";

    const providerPaths = {
      google: "/test/gmail/auth/login",
      microsoft: "/test/outlook/auth/login",
      slack: "/test/slack/auth/login",
    };

    const url =
      `https://whitecel.com${providerPaths[provider]}` +
      `?uid_hash=${hash}` +
      `&scopes=${scopes}` +
      `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}`;

    setLoader(true);
    try {
      const isAvailable = await InAppBrowser.isAvailable();
      if (!isAvailable) {
        await Linking.openURL(url);
        return;
      }

      await new Promise((r) => setTimeout(r, 300));
      await InAppBrowser.open(url, {
        showTitle: false,
        toolbarColor: "#000",
        enableUrlBarHiding: true,
        enableDefaultShare: false,
      });

      // ── Browser closed: attempt hash exchange ─────────────────────────────
      // Mirrors the web app's popup.closed fallback in authService.ts:
      // when the popup closes, we exchange the original hash for a token
      // (backend stores the hash server-side after successful OAuth).
      try {
        const res = await http.post("/test/hash/users_cloud/token", {
          username: hash,
          resource: "hash",
        });

        if (res.data?.access_token) {
          dispatch(
            setCredentials({
              token: res.data.access_token,
              email: res.data.email || "",
              resource: res.data.resource || "hash",
            })
          );
          Toast.show({ type: "success", text1: "Login successful" });
        }
        // If no token is returned, the user likely cancelled — stay on login silently
      } catch (exchangeErr) {
        // Auth was not completed (user cancelled or backend error) — don't alarm the user
        console.warn("OAuth hash exchange failed:", exchangeErr.message);
      }
    } catch (err) {
      console.error("OAuth error:", err);
      Toast.show({ type: "error", text1: "OAuth error", text2: err.message });
    } finally {
      setLoader(false);
    }
  };

  // ── UI ────────────────────────────────────────────────────────────────────
  return (
    <ScrollView contentContainerStyle={styles.container}>
      {/* Logo */}
      <Text style={styles.logo}>CASP</Text>
      <Text style={styles.title}>Welcome back</Text>
      <Text style={styles.subtitle}>Sign in to your account</Text>

      {/* Username */}
      <Text style={styles.label}>Email / Username</Text>
      <TextInput
        placeholder="Enter your email or username"
        placeholderTextColor="#777"
        style={styles.input}
        value={username}
        onChangeText={setUsername}
        autoCapitalize="none"
        autoComplete="username"
        keyboardType="email-address"
      />

      {/* Password */}
      <Text style={styles.label}>Password</Text>
      <View style={styles.passwordContainer}>
        <TextInput
          placeholder="Password"
          placeholderTextColor="#777"
          style={styles.passwordInput}
          value={password}
          onChangeText={setPassword}
          secureTextEntry={!showPassword}
          autoComplete="current-password"
        />
        <TouchableOpacity
          style={styles.eyeButton}
          onPress={() => setShowPassword((v) => !v)}
        >
          <FontAwesome
            name={showPassword ? "eye-slash" : "eye"}
            size={18}
            color="#777"
          />
        </TouchableOpacity>
      </View>

      {/* Login Button */}
      <TouchableOpacity
        style={[styles.button, loading && { opacity: 0.7 }]}
        onPress={handleLogin}
        disabled={loading}
      >
        {loading ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.buttonText}>Login</Text>
        )}
      </TouchableOpacity>

      {/* Social Login */}
      <View style={styles.dividerRow}>
        <View style={styles.dividerLine} />
        <Text style={styles.dividerText}>or continue with</Text>
        <View style={styles.dividerLine} />
      </View>

      <View style={styles.oauthRow}>
        {[
          { name: "google", icon: "google", loader: loadingGoogle },
          { name: "microsoft", icon: "windows", loader: loadingMicrosoft },
          { name: "slack", icon: "slack", loader: loadingSlack },
        ].map(({ name, icon, loader }) => (
          <TouchableOpacity
            key={name}
            style={[styles.oauthButton, loader && { opacity: 0.6 }]}
            onPress={() => openOAuth(name)}
            disabled={loader || loading}
          >
            {loader ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <>
                <FontAwesome name={icon} size={20} color="#fff" />
                <Text style={styles.oauthText}>
                  {name.charAt(0).toUpperCase() + name.slice(1)}
                </Text>
              </>
            )}
          </TouchableOpacity>
        ))}
      </View>
    </ScrollView>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    backgroundColor: "#000",
    justifyContent: "center",
    padding: 32,
  },
  logo: {
    color: "#3b82f6",
    fontSize: 32,
    fontWeight: "bold",
    textAlign: "center",
    marginBottom: 24,
  },
  title: {
    color: "#fff",
    fontSize: 24,
    fontWeight: "700",
    textAlign: "center",
    marginBottom: 8,
  },
  subtitle: {
    color: "#bbb",
    fontSize: 16,
    textAlign: "center",
    marginBottom: 32,
  },
  label: { color: "#ccc", fontSize: 14, marginBottom: 6 },
  input: {
    backgroundColor: "#111",
    color: "#fff",
    borderWidth: 1,
    borderColor: "#333",
    borderRadius: 8,
    padding: 12,
    marginBottom: 16,
  },
  passwordContainer: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#111",
    borderWidth: 1,
    borderColor: "#333",
    borderRadius: 8,
    marginBottom: 16,
  },
  passwordInput: {
    flex: 1,
    color: "#fff",
    padding: 12,
  },
  eyeButton: {
    paddingHorizontal: 12,
  },
  button: {
    backgroundColor: "#2563eb",
    borderRadius: 8,
    paddingVertical: 14,
    alignItems: "center",
    marginBottom: 24,
  },
  buttonText: { color: "#fff", fontSize: 16, fontWeight: "600" },
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 16,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: "#333",
  },
  dividerText: {
    color: "#777",
    fontSize: 12,
    marginHorizontal: 10,
  },
  oauthRow: { flexDirection: "row", justifyContent: "space-between" },
  oauthButton: {
    flex: 1,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#111",
    marginHorizontal: 4,
    borderRadius: 8,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "#333",
  },
  oauthText: { color: "#fff", marginLeft: 8, fontSize: 13 },
});
