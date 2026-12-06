import { useCallback, useEffect, useRef, useState } from 'react';

export interface AvailableCameraDevice {
  deviceId: string;
  label: string;
}

export interface ConnectedCamera {
  id: string;
  kind: 'webcam' | 'network' | 'photo';
  deviceId?: string;
  label: string;
  angleNote: string;
  stream?: MediaStream;
  snapshotUrl?: string;
  isLive: boolean;
  error?: string;
}

const DEFAULT_ANGLES = [
  'Overhead Workbench',
  'Side Table & Door',
  'Left Shelf / Rack',
  'Close-Up Mat',
];

export function useMultiCamera() {
  const [availableDevices, setAvailableDevices] = useState<AvailableCameraDevice[]>([]);
  const [cameras, setCameras] = useState<ConnectedCamera[]>([]);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const streamsRef = useRef<Map<string, MediaStream>>(new Map());

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const cams = list
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `USB / Built-in Camera ${idx + 1}`,
        }));
      setAvailableDevices(cams);
      return cams;
    } catch {
      return [];
    }
  }, []);

  const connectWebcam = useCallback(
    async (deviceId?: string, customLabel?: string) => {
      setGlobalError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setGlobalError('Camera API requires HTTPS or localhost. You can still upload a photo feed.');
        return null;
      }

      // Avoid opening the exact same device twice
      if (deviceId) {
        const already = cameras.find((c) => c.kind === 'webcam' && c.deviceId === deviceId);
        if (already) return already;
      }

      try {
        const constraints: MediaStreamConstraints = {
          audio: false,
          video: deviceId
            ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        };
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        const devices = await refreshDevices();
        const trackSettings = stream.getVideoTracks()[0]?.getSettings();
        const resolvedDeviceId = deviceId || trackSettings?.deviceId || `cam_${Date.now()}`;
        const deviceInfo = devices.find((d) => d.deviceId === resolvedDeviceId);
        const id = `cam_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;

        streamsRef.current.set(id, stream);

        const nextCam: ConnectedCamera = {
          id,
          kind: 'webcam',
          deviceId: resolvedDeviceId,
          label: customLabel?.trim() || `Cam ${cameras.length + 1} · ${DEFAULT_ANGLES[cameras.length % DEFAULT_ANGLES.length]}`,
          angleNote: deviceInfo?.label || 'Live webcam',
          stream,
          isLive: true,
        };

        setCameras((prev) => [...prev, nextCam]);
        return nextCam;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to connect camera';
        setGlobalError(msg);
        return null;
      }
    },
    [cameras, refreshDevices]
  );

  const addNetworkCamera = useCallback((url: string, label: string) => {
    const cleanUrl = url.trim();
    if (!cleanUrl) return null;
    const id = `net_${Date.now().toString(36)}`;
    const cam: ConnectedCamera = {
      id,
      kind: 'network',
      label: label.trim() || `IP Cam ${cameras.length + 1}`,
      angleNote: cleanUrl,
      snapshotUrl: cleanUrl,
      isLive: true,
    };
    setCameras((prev) => [...prev, cam]);
    return cam;
  }, [cameras.length]);

  const addPhotoFeed = useCallback((dataUrl: string, label?: string) => {
    const id = `img_${Date.now().toString(36)}`;
    const cam: ConnectedCamera = {
      id,
      kind: 'photo',
      label: label?.trim() || `Photo Feed ${cameras.length + 1}`,
      angleNote: 'Uploaded bench view',
      snapshotUrl: dataUrl,
      isLive: true,
    };
    setCameras((prev) => [...prev, cam]);
    return cam;
  }, [cameras.length]);

  const renameCamera = useCallback((id: string, label: string) => {
    setCameras((prev) => prev.map((c) => (c.id === id ? { ...c, label } : c)));
  }, []);

  const disconnectCamera = useCallback((id: string) => {
    const stream = streamsRef.current.get(id);
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      streamsRef.current.delete(id);
    }
    setCameras((prev) => prev.filter((c) => c.id !== id));
  }, []);

  const disconnectAll = useCallback(() => {
    for (const stream of streamsRef.current.values()) {
      stream.getTracks().forEach((t) => t.stop());
    }
    streamsRef.current.clear();
    setCameras([]);
  }, []);

  useEffect(() => {
    void refreshDevices();
    return () => {
      for (const stream of streamsRef.current.values()) {
        stream.getTracks().forEach((t) => t.stop());
      }
      streamsRef.current.clear();
    };
  }, [refreshDevices]);

  return {
    availableDevices,
    cameras,
    globalError,
    refreshDevices,
    connectWebcam,
    addNetworkCamera,
    addPhotoFeed,
    renameCamera,
    disconnectCamera,
    disconnectAll,
  };
}
