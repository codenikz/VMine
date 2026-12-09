import React, {
  forwardRef,
  useImperativeHandle,
  useMemo,
  useState,
} from "react";
import { StyleSheet, type StyleProp, type ViewStyle } from "react-native";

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

const DEFAULT_REGION: Region = {
  latitude: 14.1408,
  longitude: 121.4156,
  latitudeDelta: 0.5,
  longitudeDelta: 0.5,
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[char];
  });

type WebMarker = {
  latitude: number;
  longitude: number;
  title: string;
  description: string;
  image?: string;
  border?: string;
};

const NativeMap = forwardRef<NativeMapRef, NativeMapProps>(
  ({ style, initialRegion, children }, ref) => {
    const [region, setRegion] = useState<Region>(initialRegion || DEFAULT_REGION);

    const markers = useMemo<WebMarker[]>(() => {
      return React.Children.toArray(children)
        .filter(React.isValidElement)
        .map((element: any) => {
          const marker = element.props as NativeMarkerProps;
          const avatar = React.isValidElement(marker.children)
            ? (marker.children.props as { uri?: string; border?: string })
            : {};

          return {
            latitude: marker.coordinate.latitude,
            longitude: marker.coordinate.longitude,
            title: marker.title || "",
            description: marker.description || "",
            image: avatar.uri,
            border: avatar.border || "#ef4444",
          };
        })
        .filter(
          (marker) =>
            Number.isFinite(marker.latitude) && Number.isFinite(marker.longitude)
        );
    }, [children]);

    useImperativeHandle(ref, () => ({
      animateToRegion: (nextRegion) => {
        setRegion(nextRegion);
      },
      fitToCoordinates: (coordinates) => {
        if (!coordinates.length) return;

        const latitudes = coordinates.map((point) => point.latitude);
        const longitudes = coordinates.map((point) => point.longitude);
        const minLat = Math.min(...latitudes);
        const maxLat = Math.max(...latitudes);
        const minLng = Math.min(...longitudes);
        const maxLng = Math.max(...longitudes);

        setRegion({
          latitude: (minLat + maxLat) / 2,
          longitude: (minLng + maxLng) / 2,
          latitudeDelta: Math.max((maxLat - minLat) * 1.8, 0.01),
          longitudeDelta: Math.max((maxLng - minLng) * 1.8, 0.01),
        });
      },
    }));

    const markerJson = JSON.stringify(markers).replace(/</g, "\\u003c");
    const html = `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
  <style>
    html, body, #map { width:100%; height:100%; margin:0; padding:0; overflow:hidden; }
    .leaflet-container { font-family:Arial,sans-serif; }
    .avatar-pin { width:46px; height:46px; box-sizing:border-box; border:3px solid var(--pin-border,#ef4444); border-radius:50%; background:#e5e7eb; overflow:hidden; display:flex; align-items:center; justify-content:center; box-shadow:0 2px 8px #0005; }
    .avatar-pin img { width:100%; height:100%; object-fit:cover; }
    .avatar-fallback { color:#6b7280; font-size:21px; }
    .pin-wrap { display:flex; flex-direction:column; align-items:center; }
    .pin-tip { width:0; height:0; border-left:6px solid transparent; border-right:6px solid transparent; border-top:9px solid var(--pin-border,#ef4444); margin-top:-1px; }
  </style>
</head>
<body>
  <div id="map"></div>
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <script>
    const map = L.map('map', { zoomControl:true, scrollWheelZoom:true }).setView(
      [${region.latitude}, ${region.longitude}],
      Math.max(3, Math.min(18, Math.round(Math.log2(360 / Math.max(${region.latitudeDelta}, ${region.longitudeDelta}, 0.005)))))
    );
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom:19,
      attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);

    const markerData = ${markerJson};
    markerData.forEach((item) => {
      const border = /^#[0-9a-fA-F]{3,8}$/.test(item.border || '') ? item.border : '#ef4444';
      const image = item.image ? '<img src="' + String(item.image).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;') + '" />' : '<span class="avatar-fallback">●</span>';
      const icon = L.divIcon({
        className:'',
        html:'<div class="pin-wrap" style="--pin-border:' + border + '"><div class="avatar-pin">' + image + '</div><div class="pin-tip"></div></div>',
        iconSize:[48,58],
        iconAnchor:[24,58]
      });
      const marker = L.marker([item.latitude, item.longitude], { icon }).addTo(map);
      if (item.title || item.description) {
        const popup = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = item.title;
        const description = document.createElement('div');
        description.textContent = item.description;
        popup.appendChild(title);
        popup.appendChild(description);
        marker.bindPopup(popup);
      }
    });

    if (markerData.length > 1) {
      map.fitBounds(L.latLngBounds(markerData.map(m => [m.latitude, m.longitude])), { padding:[50,50] });
    } else if (markerData.length === 1) {
      map.setView([markerData[0].latitude, markerData[0].longitude], 14);
    }
  </script>
</body>
</html>`;

    const flattenedStyle = StyleSheet.flatten(style) || {};
    const iframeStyle = {
      width: "100%",
      height: "100%",
      minHeight: 300,
      border: "none",
      display: "block",
      ...flattenedStyle,
    } as React.CSSProperties;

    return React.createElement("iframe" as any, {
      title: "Location Sharing Map",
      srcDoc: html,
      style: iframeStyle,
      allowFullScreen: true,
      loading: "eager",
    });
  }
);

NativeMap.displayName = "NativeMap";
export default NativeMap;
