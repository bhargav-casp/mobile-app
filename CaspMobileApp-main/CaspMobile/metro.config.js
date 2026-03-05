const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);

// --- FIX: react-native-gesture-handler forceTouch requires Worklets plugin ---
config.transformer = {
  ...config.transformer,
  unstable_allowRequireContext: true,
};

config.resolver = {
  ...config.resolver,
  extraNodeModules: {
    "react-native-worklets": require.resolve("react-native-worklets"),
  },
};

// Wrap with NativeWind (Tailwind support)
module.exports = withNativeWind(config, { input: "./global.css" });

