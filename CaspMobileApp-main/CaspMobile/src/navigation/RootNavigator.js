import React, { useEffect } from "react";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { NavigationContainer } from "@react-navigation/native";
import { navigationRef, navigate } from "./NavigationService";
import { useSelector } from "react-redux";
import Toast from "react-native-toast-message";
// import PushNotification from "react-native-push-notification";

// Screens
import LoginScreen from "../screens/LoginScreen";
import DrawerNavigator from "./DrawerNavigator";
import VoiceCallScreen from "../screens/VoiceCallScreen";
import AddUserScreen from "../screens/AddUserScreen";
import TalkWithAI from "../screens/TalkWithAI";
import IncomingCallScreen from "../screens/IncomingCallScreen";

const Stack = createNativeStackNavigator();

export default function RootNavigator() {

  // useEffect(() => {
  //   // Configure push notifications only once
  //   try {
  //     PushNotification.configure({
  //       onNotification: function (notification) {
  //         const data = notification.userInfo;
  //         if (data?.caller) {
  //           navigate("IncomingCallScreen", {
  //             callId: data.callId,
  //             caller: data.caller,
  //             ws_url: data.ws_url,
  //           });
  //         }
  //       },
  //       popInitialNotification: true,
  //       requestPermissions: true,
  //     });
  //     // Create Android channel for incoming call notifications
  //     PushNotification.createChannel(
  //       {
  //         channelId: "casp-call-channel",
  //         channelName: "CASP Incoming Calls",
  //         importance: 4,
  //         vibrate: true,
  //       },
  //       (created) => console.log("📡 Notification channel created:", created)
  //     );
  //   } catch (e) {
  //     console.warn('PushNotification init skipped:', e);
  //   }
  // }, []);

  const { isAuthenticated } = useSelector((state) => state.admin);

  return (
    <NavigationContainer ref={navigationRef}>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        {!isAuthenticated ? (
          <Stack.Screen name="Login" component={LoginScreen} />
        ) : (
          <>
            {/* Main app */}
            <Stack.Screen name="Main" component={DrawerNavigator} />

            {/* Add User */}
            <Stack.Screen
              name="AddUser"
              component={AddUserScreen}
              options={{
                headerShown: true,
                title: "Add User",
                headerStyle: { backgroundColor: "#000" },
                headerTintColor: "#fff",
              }}
            />

            {/* AI Talk Screen */}
            <Stack.Screen
              name="TalkWithAI"
              component={TalkWithAI}
              options={{ headerShown: false }}
            />

            {/* Voice call */}
            <Stack.Screen
              name="VoiceCallScreen"
              component={VoiceCallScreen}
              options={{ headerShown: false }}
            />

            {/* Incoming call screen */}
            <Stack.Screen
              name="IncomingCallScreen"
              component={IncomingCallScreen}
              options={{ headerShown: false }}
            />
          </>
        )}
      </Stack.Navigator>

      <Toast />
    </NavigationContainer>
  );
}
