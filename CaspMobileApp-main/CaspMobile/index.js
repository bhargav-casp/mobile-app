import { AppRegistry } from "react-native";
import { registerRootComponent } from "expo";
import "react-native-gesture-handler";
import App from "./App";
import "./src/call/IncomingCallHandler"; // self-registers IncomingCallEvent headless task
import CellularCallHandler from "./src/call/CellularCallHandler";

// 🧠 Register main app
registerRootComponent(App);

// 📱 Cellular background call handler (real phone calls)
AppRegistry.registerHeadlessTask(
  "CellularCallEvent",
  () => CellularCallHandler
);
