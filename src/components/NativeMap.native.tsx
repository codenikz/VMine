import React, { forwardRef, useImperativeHandle, useRef } from "react";
import MapView, {
  Marker,
  PROVIDER_GOOGLE as RN_PROVIDER_GOOGLE,
  type Region,
  type LatLng,
} from "react-native-maps";
import type { StyleProp, ViewStyle } from "react-native";

export type { Region, LatLng };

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
export { Marker };

const NativeMap = forwardRef<NativeMapRef, NativeMapProps>(
  (
    {
      style,
      provider,
      initialRegion,
      liteMode,
      scrollEnabled,
      zoomEnabled,
      rotateEnabled,
      pitchEnabled,
      toolbarEnabled,
      showsUserLocation,
      showsCompass,
      children,
    },
    ref
  ) => {
    const mapRef = useRef<MapView>(null);

    useImperativeHandle(ref, () => ({
      animateToRegion: (region, duration = 500) => {
        mapRef.current?.animateToRegion(region, duration);
      },
      fitToCoordinates: (coordinates, options) => {
        if (!coordinates.length) return;
        mapRef.current?.fitToCoordinates(coordinates, {
          edgePadding: options?.edgePadding ?? {
            top: 50,
            right: 50,
            bottom: 50,
            left: 50,
          },
          animated: options?.animated ?? true,
        });
      },
    }));

    return (
      <MapView
        ref={mapRef}
        style={style}
        provider={provider === PROVIDER_GOOGLE ? RN_PROVIDER_GOOGLE : undefined}
        initialRegion={initialRegion}
        liteMode={liteMode}
        scrollEnabled={scrollEnabled}
        zoomEnabled={zoomEnabled}
        rotateEnabled={rotateEnabled}
        pitchEnabled={pitchEnabled}
        toolbarEnabled={toolbarEnabled}
        showsUserLocation={showsUserLocation}
        showsCompass={showsCompass}
      >
        {children}
      </MapView>
    );
  }
);

NativeMap.displayName = "NativeMap";
export default NativeMap;
