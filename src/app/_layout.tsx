import { Stack } from "expo-router";
import { SafeAreaProvider } from "react-native-safe-area-context";
import "../../global.css";


export default function RootLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: "slide_from_right", // Nagbibigay ng smooth slide animation
      }}
    >
      <Stack.Screen name="Home" />
      <Stack.Screen name="Profile" />
    </Stack>
  );
}