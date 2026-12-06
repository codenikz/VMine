import React from "react";
import { Platform, View, StyleSheet } from "react-native";

export function ResponsiveContainer({ children }: { children: React.ReactNode }) {
  if (Platform.OS !== "web") return <>{children}</>;
  return (
    <View style={styles.outer}>
      <View style={styles.inner}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  outer: { flex: 1, alignItems: "center", backgroundColor: "#000" },
  inner: { flex: 1, width: "100%", maxWidth: 480 },
});
