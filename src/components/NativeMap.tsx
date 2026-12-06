import React, { forwardRef, useImperativeHandle } from "react";
import { View, Text, StyleProp, ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";

export type Region = {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
};

export type LatLng = {
  latitude: number;
  longitude: number;
};

export type NativeMapRef = {
  animateToRegion: (region: Region, duration?: number) => void;
  fitToCoordinates: (
    coordinates: LatLng[],
    options?: {
      edgePadding?: { top: number; right: number; bottom: number; left: number };
      animated?: boolean;
    }
  ) => void;
};

export type NativeMapProps = {
  style?: StyleProp<ViewStyle>;
  provider?: string | null;
  initialRegion?: Region;
  liteMode?: boolean;
  scrollEnabled?: boolean;
  zoomEnabled?: boolean;
  rotateEnabled?: boolean;
  pitchEnabled?: boolean;
  toolbarEnabled?: boolean;
  showsUserLocation?: boolean;
  showsCompass?: boolean;
  children?: React.ReactNode;
};

export type NativeMarkerProps = {
  coordinate: LatLng;
  anchor?: { x: number; y: number };
  title?: string;
  description?: string;
  children?: React.ReactNode;
};

export const PROVIDER_GOOGLE = "google";

export const Marker = (_props: NativeMarkerProps) => null;

const NativeMap = forwardRef<NativeMapRef, NativeMapProps>(
  ({ style, initialRegion }, ref) => {
    useImperativeHandle(ref, () => ({
      animateToRegion: () => {},
      fitToCoordinates: () => {},
    }));

    return (
      <View
        style={[
          {
            backgroundColor: "#e5e7eb",
            alignItems: "center",
            justifyContent: "center",
            padding: 12,
          },
          style,
        ]}
      >
        <Ionicons name="map-outline" size={28} color="#dc2626" />
        <Text
          style={{
            marginTop: 6,
            fontSize: 12,
            fontWeight: "600",
            color: "#374151",
            textAlign: "center",
          }}
        >
          {initialRegion
            ? `${initialRegion.latitude.toFixed(4)}, ${initialRegion.longitude.toFixed(4)}`
            : "Map Preview"}
        </Text>
      </View>
    );
  }
);

NativeMap.displayName = "NativeMap";

export default NativeMap;
