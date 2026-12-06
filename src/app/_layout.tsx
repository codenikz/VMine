import { Stack } from "expo-router";
import { SafeAreaProvider } from "react-native-safe-area-context";
import "../../global.css";
import { ResponsiveContainer } from "../components/ResponsiveContainer";

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ResponsiveContainer>
        <Stack
          screenOptions={{
            headerShown: false,
            animation: "slide_from_right",
          }}
        >
          <Stack.Screen name="Home" />
          <Stack.Screen name="Profile" />
        </Stack>
      </ResponsiveContainer>
    </SafeAreaProvider>
  );
}